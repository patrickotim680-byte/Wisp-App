// Builds the real-time audio-processing graph behind the Voice Isolator and
// Studio Voice recording profiles. Everything here runs on-device, inside
// the browser's own audio rendering thread — no microphone audio is ever
// sent anywhere, and nothing in this file touches the network.
//
// "Clean Voice" is deliberately NOT routed through this graph at all: it's
// the recorder's original behaviour (the browser's own built-in echo
// cancellation / noise suppression), costing nothing extra. The two
// enhanced profiles add a chain of real DSP stages on top of that, built
// from stock Web Audio nodes plus three small AudioWorkletProcessors (see
// voice-worklet.js) for the pieces a built-in node can't do: adaptive
// noise suppression, split-band de-essing, and a speech-gated gain limiter.
//
// Note on "AI": this ships as pure, real-time signal processing rather than
// a trained neural model, since a genuine model's weights would have to be
// fetched from somewhere, and this build has no network access to do that.
// The denoiser is a minimum-statistics noise tracker feeding a
// decision-directed Wiener filter — the same family of technique that sits
// underneath most non-ML "remove background noise" tools. voice-worklet.js
// is written as a single drop-in stage so a WASM/ONNX model can be swapped in
// later behind the same interface without touching this file's graph wiring.

export const VOICE_PROFILES = [
  { id: 'clean', label: 'Clean Voice', icon: 'mic', blurb: 'Original mic quality' },
  { id: 'isolator', label: 'Voice Isolator', icon: 'wave', blurb: 'Cuts background noise' },
  { id: 'studio', label: 'Studio Voice', icon: 'spark', blurb: 'Isolator + studio polish' },
];

const KEY = 'wisp.voiceProfile';
export function getVoiceProfile() {
  try {
    const v = localStorage.getItem(KEY);
    return VOICE_PROFILES.some(p => p.id === v) ? v : 'isolator';
  } catch { return 'isolator'; }
}
export function setVoiceProfile(id) {
  try { localStorage.setItem(KEY, id); } catch { /* private mode, quota */ }
}

export const DSP_SUPPORTED = typeof AudioWorkletNode !== 'undefined';

// An AudioWorklet module belongs to ONE AudioContext: addModule() on context A
// registers the processors in A's global scope only. Every recording builds a
// fresh context, so the load has to happen per context. (It used to be cached
// in a single module-level promise, which meant the cleaner worked for the
// first recording of a page load and every later one silently fell back to
// the raw microphone.) A failed load is also not remembered, so a transient
// error doesn't disable the cleaner until the next reload.
const workletLoads = new WeakMap();
function ensureWorklet(ctx) {
  let p = workletLoads.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(new URL('./voice-worklet.js', import.meta.url));
    workletLoads.set(ctx, p);
    p.catch(() => workletLoads.delete(ctx));
  }
  return p;
}

/* Builds the processing graph for one recording.
   Returns { processedStream, context, cleanup(), ok }.
   `context` is the AudioContext the graph runs on (null for Clean Voice,
   which builds no graph at all) — the recorder reuses it for the live
   waveform/noise meter instead of opening a second one. `cleanup()` tears
   every node down and must be called exactly once, when the recording (and
   any metering off of it) is completely done. `ok` is false only when an
   enhanced profile was requested but the graph could not be built and the
   raw microphone is being returned instead. */
export async function buildVoiceGraph(micStream, profileId) {
  if (profileId === 'clean' || !DSP_SUPPORTED) {
    return { processedStream: micStream, context: null, cleanup() {}, ok: profileId === 'clean' };
  }

  // 'playback' = larger render buffer: this graph is recorded, not monitored,
  // so trading a few ms of latency for no underruns on a weak phone is right.
  let ctx;
  try { ctx = new AudioContext({ latencyHint: 'playback' }); } catch { ctx = new AudioContext(); }
  try {
    // A context created outside a user gesture (the mic permission prompt can
    // eat the gesture) starts suspended and would record pure silence.
    if (ctx.state === 'suspended') await ctx.resume();
    await ensureWorklet(ctx);

    // The browser's own auto-gain pumps the level up in every pause, which
    // makes the noise floor move around under the denoiser. Our chain does its
    // own (speech-gated) levelling, so turn the browser's off.
    try {
      const track = micStream.getAudioTracks && micStream.getAudioTracks()[0];
      if (track && track.applyConstraints) await track.applyConstraints({ autoGainControl: false });
    } catch { /* not supported on this browser/track: carry on */ }

    const src = ctx.createMediaStreamSource(micStream);

    // Rumble/wind cut — shared by both enhanced profiles.
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass'; rumble.frequency.value = 80; rumble.Q.value = 0.7;

    // The noise-isolation core: a minimum-statistics noise tracker that keeps
    // learning the room (but never learns the speaker), driving a
    // decision-directed Wiener filter smoothed to avoid warbly "musical noise".
    const gate = new AudioWorkletNode(ctx, 'wisp-spectral-gate', {
      numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit',
      processorOptions: { strength: profileId === 'studio' ? 0.8 : 1 },
    });
    src.connect(rumble).connect(gate);

    let chainEnd = gate;
    if (profileId === 'studio') {
      // Fixed, voice-tailored EQ: trims boxiness, lifts presence so the
      // voice reads clearly through a phone speaker, adds a touch of air.
      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf'; lowShelf.frequency.value = 180; lowShelf.gain.value = -2;
      const boxCut = ctx.createBiquadFilter();
      boxCut.type = 'peaking'; boxCut.frequency.value = 320; boxCut.Q.value = 1.1; boxCut.gain.value = -2.5;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking'; presence.frequency.value = 3200; presence.Q.value = 1; presence.gain.value = 3;
      const air = ctx.createBiquadFilter();
      air.type = 'highshelf'; air.frequency.value = 9000; air.gain.value = 1.5;

      // Vocal-bus style dynamic compression — a real compressor, tuned
      // gently so it evens levels out without audibly pumping.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 24; comp.ratio.value = 3;
      comp.attack.value = 0.004; comp.release.value = 0.22;

      // Split-band de-esser: a sidechain bandpass feeds an envelope
      // follower whose output drives a peaking filter's own gain AudioParam
      // at audio rate, so the cut only happens exactly when and where
      // sibilance (s / sh / t sounds) actually occurs.
      const sibBand = ctx.createBiquadFilter();
      sibBand.type = 'bandpass'; sibBand.frequency.value = 6500; sibBand.Q.value = 1.1;
      const deEnv = new AudioWorkletNode(ctx, 'wisp-deesser-envelope', {
        numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit',
        processorOptions: { threshold: 0.02, maxCutDb: 9 },
      });
      const deEq = ctx.createBiquadFilter();
      deEq.type = 'peaking'; deEq.frequency.value = 6500; deEq.Q.value = 1.1; deEq.gain.value = 0;

      // Speech-gated loudness balancing + a transparent soft-knee limiter, so
      // nothing ever hard-clips — and the pauses are never boosted.
      const loud = new AudioWorkletNode(ctx, 'wisp-loudness-limiter', {
        numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit',
        processorOptions: { targetRms: 0.09, maxGain: 6, minGain: 0.4 },
      });

      gate.connect(lowShelf).connect(boxCut).connect(presence).connect(air).connect(comp).connect(deEq);
      comp.connect(sibBand).connect(deEnv).connect(deEq.gain); // sidechain -> audio-rate gain modulation
      deEq.connect(loud);
      chainEnd = loud;
    }

    const dest = ctx.createMediaStreamDestination();
    chainEnd.connect(dest);

    return {
      processedStream: dest.stream,
      context: ctx,
      ok: true,
      cleanup() {
        try { src.disconnect(); } catch { /* already torn down */ }
        try { ctx.close(); } catch { /* already closed */ }
      },
    };
  } catch (e) {
    try { ctx.close(); } catch { /* ignore */ }
    console.error('Voice DSP graph failed, falling back to raw mic audio', e);
    return { processedStream: micStream, context: null, cleanup() {}, ok: false, error: e };
  }
}
