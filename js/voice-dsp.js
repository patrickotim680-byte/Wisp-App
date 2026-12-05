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
// noise-floor tracking, split-band de-essing, and an automatic-gain limiter.
//
// Note on "AI": this ships as pure, real-time signal processing rather than
// a trained neural model, since a genuine model's weights would have to be
// fetched from somewhere, and this build has no network access to do that.
// The spectral-gate stage uses the same adaptive-noise-floor technique that
// sits underneath most non-ML "remove background noise" tools (Audacity's
// Noise Reduction, early RNNoise-era de-noisers), tuned to run in real time
// on modest hardware. voice-worklet.js is written as a single drop-in stage
// so a WASM/ONNX model can be swapped in later behind the same interface
// without touching this file's graph wiring.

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

let workletReady = null;
function ensureWorklet(ctx) {
  if (!workletReady) workletReady = ctx.audioWorklet.addModule(new URL('./voice-worklet.js', import.meta.url));
  return workletReady;
}

/* Builds the processing graph for one recording.
   Returns { processedStream, context, cleanup() }.
   `context` is the AudioContext the graph runs on (null for Clean Voice,
   which builds no graph at all) — the recorder reuses it for the live
   waveform/noise meter instead of opening a second one. `cleanup()` tears
   every node down and must be called exactly once, when the recording (and
   any metering off of it) is completely done. */
export async function buildVoiceGraph(micStream, profileId) {
  if (profileId === 'clean' || !DSP_SUPPORTED) {
    return { processedStream: micStream, context: null, cleanup() {} };
  }

  const ctx = new AudioContext();
  try {
    await ensureWorklet(ctx);
    const src = ctx.createMediaStreamSource(micStream);

    // Rumble/wind cut — shared by both enhanced profiles.
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass'; rumble.frequency.value = 80; rumble.Q.value = 0.7;

    // The noise-isolation core: adaptive spectral gating that keeps learning
    // the room's noise print, plus a level-based expander that leans on
    // whichever voice is loudest (the person holding the phone) and eases
    // back anything quieter behind it — another conversation, a TV — without
    // ever fully muting a word.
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

      // Automatic loudness balancing + a soft-knee limiter, so nothing ever
      // hard-clips — even a sudden loud word right after a quiet one.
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
      cleanup() {
        try { src.disconnect(); } catch { /* already torn down */ }
        try { ctx.close(); } catch { /* already closed */ }
      },
    };
  } catch (e) {
    try { ctx.close(); } catch { /* ignore */ }
    console.error('Voice DSP graph failed, falling back to raw mic audio', e);
    return { processedStream: micStream, context: null, cleanup() {} };
  }
}
