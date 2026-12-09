// Real-time, on-device audio processing that runs inside the browser's own
// audio rendering thread (AudioWorkletGlobalScope) — no network, no shipped
// model weights, nothing leaves the phone. Three processors live here:
//
//   wisp-spectral-gate     the denoiser. STFT (1024-pt, 75% overlap, sqrt-Hann
//                          analysis + synthesis) with VAD-aware two-stage
//                          noise tracking, decision-directed Wiener gain,
//                          speech-presence-shaped spectral flooring and
//                          adaptive over-subtraction. It is still DSP, not a
//                          neural source-separation model.
//   wisp-deesser-envelope  a sidechain envelope follower for a split-band
//                          de-esser (see voice-dsp.js for how its output
//                          drives a filter's gain AudioParam).
//   wisp-loudness-limiter  slow, speech-gated automatic gain control plus a
//                          transparent soft-knee limiter. It never raises the
//                          level of pauses (that would undo the denoising).
//
// This is genuine signal processing, computed sample-by-sample in real
// time — not a cosmetic effect layered on top of the recording.

const SR = (typeof sampleRate === 'number' && sampleRate > 0) ? sampleRate : 48000;

const FFT_SIZE = 1024;           // ~21ms @ 48kHz; ~47Hz bins resolve pitch harmonics
const OVERLAP = 4;               // 75% overlap: smooth reconstruction, no frame-edge clicks
const HOP = FFT_SIZE / OVERLAP;

/* Compact iterative radix-2 FFT, computed in place on parallel real/imag
   arrays whose length must be a power of two. Twiddles are precomputed once. */
const TW_RE = new Float32Array(FFT_SIZE / 2);
const TW_IM = new Float32Array(FFT_SIZE / 2);
for (let i = 0; i < FFT_SIZE / 2; i++) {
  TW_RE[i] = Math.cos((2 * Math.PI * i) / FFT_SIZE);
  TW_IM[i] = -Math.sin((2 * Math.PI * i) / FFT_SIZE);
}
function fftInPlace(re, im, invert) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = TW_RE[t], wi = invert ? -TW_IM[t] : TW_IM[t];
        const a = i + k, b = a + half;
        const bR = re[b] * wr - im[b] * wi;
        const bI = re[b] * wi + im[b] * wr;
        re[b] = re[a] - bR; im[b] = im[a] - bI;
        re[a] += bR; im[a] += bI;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

class SpectralGateProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // Live-call control: toggle, strength and periodic timing metrics. Voice
    // notes never send these messages, so their behaviour is unchanged.
    this._bypass = false;
    this._liveCall = !!(options.processorOptions && options.processorOptions.liveCall);
    this._mFrames = 0; this._mLast = 0; this._warm = 0;
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'set-enabled') this._bypass = !m.enabled;
      else if (m.type === 'set-strength') {
        // strength controls both how deep pure-noise gaps go and how much of
        // the old floor we keep under likely speech bins.
        const k = Math.max(0, Math.min(1, +m.strength || 0));
        this.floorSpeech = 0.16 - 0.09 * k;
        this.floorNoise = Math.max(0.025, this.floorSpeech * 0.42);
        this.floor = this.floorSpeech;
        this.bias = 1.8 + 0.7 * k;
      }
      else if (m.type === 'close') this._bypass = true;
    };
    const o = options.processorOptions || {};
    const strength = o.strength ?? 1;
    const N = FFT_SIZE, H = HOP, half = N / 2;
    this.N = N; this.H = H; this.half = half;

    // How hard to suppress. `floorSpeech` protects natural voice bins from
    // metallic over-cutting; `floorNoise` lets pauses and noise-dominated bins
    // go much deeper than the previous single floor. `bias` compensates the
    // minimum tracker reading slightly below the true noise mean.
    this.floorSpeech = o.floor ?? (0.16 - 0.09 * strength);      // strength 1 → -23 dB speech floor
    this.floorNoise = o.floorNoise ?? Math.max(0.025, this.floorSpeech * 0.42); // ~-32 dB in likely noise
    this.floor = this.floorSpeech;                              // kept for backward/debug compatibility
    this.bias = o.bias ?? (1.8 + 0.7 * strength);
    this.ddAlpha = o.ddAlpha ?? 0.98;                            // decision-directed smoothing
    this.beta = o.beta ?? 1.3;                                   // base over-subtraction
    this.betaMax = o.betaMax ?? 2.45;                            // stronger cut when SNR says "mostly noise"

    this.inRing = new Float32Array(N);
    this.writePtr = 0;
    this.totalIn = 0;
    this.frame = new Float32Array(N);

    // Output overlap-add ring. The reader trails the writer by N samples, by
    // which point every contributing frame has been summed (see process()).
    this.outRing = new Float32Array(N * 4);
    this.outWrite = 0;                         // ring index of the next frame's first sample
    this.outRead = 0;

    this.win = new Float32Array(N);            // sqrt of periodic Hann, used for BOTH analysis and synthesis
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    this.olaScale = 2 / OVERLAP;               // Hann at 75% overlap sums to 2

    this.re = new Float32Array(N);
    this.im = new Float32Array(N);
    this.y2 = new Float32Array(half + 1);      // instantaneous power
    this.ps = new Float32Array(half + 1);      // smoothed power
    this.noise = new Float32Array(half + 1);   // slow tracked noise power
    this.noiseFast = new Float32Array(half + 1); // fast tracker for non-stationary noise steps
    this.prev2 = new Float32Array(half + 1);   // enhanced power of the previous frame (decision-directed)
    this.gTmp = new Float32Array(half + 1);
    this.gain = new Float32Array(half + 1).fill(1);
    this.init = false;
    this.frames = 0;
    this.speech = false;
    this.speechFrames = 0;

    const hopSec = H / SR;
    this.riseQuiet = Math.pow(10, (18 / 10) * hopSec);   // slow floor may rise 18 dB/s when nobody is talking
    this.riseTalk = Math.pow(10, (1.5 / 10) * hopSec);   // ...but only 1.5 dB/s while someone is, so a long sentence is never learned as noise
    this.riseFastQuiet = Math.pow(10, (48 / 10) * hopSec); // catches fan/traffic steps in a few frames
    this.escStart = o.escStart ?? 2.5; this.escRamp = o.escRamp ?? 2.5;
    this.riseEsc = Math.pow(10, ((o.escDb ?? 7.5) / 10) * hopSec);    // extra climb allowed once "speech" has persisted unnaturally long
    const binHz = SR / N;
    this.kLo = Math.max(1, Math.round(200 / binHz));
    this.kHi = Math.min(half, Math.round(3800 / binHz));
  }

  processFrame() {
    const N = this.N, half = this.half, re = this.re, im = this.im;
    const y2 = this.y2, ps = this.ps, noise = this.noise, noiseFast = this.noiseFast;

    for (let i = 0; i < N; i++) { re[i] = this.frame[i] * this.win[i]; im[i] = 0; }
    fftInPlace(re, im, false);
    for (let k = 0; k <= half; k++) y2[k] = re[k] * re[k] + im[k] * im[k] + 1e-14;

    if (!this.init) {
      for (let k = 0; k <= half; k++) { ps[k] = y2[k]; noise[k] = y2[k]; noiseFast[k] = y2[k]; }
      this.init = true;
    }
    this.frames++;

    // Live calls only: the mic graph starts with a burst of digital silence, which
    // would seed the noise estimate ~100 dB too low and leave it climbing at
    // 1.5 dB/s (about 15 s of unfiltered audio for the other person). Until we
    // have heard ~1 s of real signal, follow the smoothed power directly. Seeding
    // high is safe: the estimate falls straight back at the first pause.
    if (this._liveCall && this._warm < 188) {
      let e = 0;
      for (let k = 0; k <= half; k++) e += y2[k];
      if (e > 1e-6 * half) {
        this._warm++;
        for (let k = 0; k <= half; k++) { ps[k] = 0.6 * ps[k] + 0.4 * y2[k]; noise[k] = ps[k]; noiseFast[k] = ps[k]; }
      }
    }

    // --- noise tracking (minimum statistics, VAD-aware, two-stage) --------
    let sp = 0, np = 0;
    for (let k = 0; k <= half; k++) ps[k] = 0.6 * ps[k] + 0.4 * y2[k];
    for (let k = this.kLo; k <= this.kHi; k++) { sp += ps[k]; np += noise[k]; }
    const ratio = sp / (np + 1e-20);
    // Hysteresis: only call it speech when the voice band stands well above the floor.
    if (this.speech) { if (ratio < 3) this.speech = false; } else if (ratio > 5) this.speech = true;
    // "Speech" that never lets up for >2.5s is far more likely a noise step
    // (fan switches on, car passes) than a sentence, so the allowed climb
    // rate ramps up the longer it persists instead of staying stuck.
    let rise = this.riseQuiet;
    if (this.speech) {
      const k = Math.min(1, Math.max(0, (this.speechFrames * this.H / SR - this.escStart) / this.escRamp));
      rise = this.riseTalk * Math.pow(this.riseEsc, k);
      this.speechFrames++;
    } else this.speechFrames = 0;

    // The fast tracker exists to catch non-stationary noise (a fan switching on,
    // a car passing, a wind gust) during PAUSES, long before the slow minimum
    // tracker catches up. It must never climb while speech is present: a 6 dB/s
    // climb across a multi-second sentence would learn vowels as noise and the
    // deeper floorNoise would then cut the voice. So it is frozen during speech
    // and only re-climbs once the VAD says the voice band has dropped away.
    const fastFrozen = this.speech;
    for (let k = 0; k <= half; k++) {
      if (ps[k] < noise[k]) noise[k] += (ps[k] - noise[k]) * 0.5;   // fall to a quiet moment right away
      else noise[k] = Math.min(ps[k], noise[k] * rise);             // climb only slowly

      if (ps[k] < noiseFast[k]) noiseFast[k] += (ps[k] - noiseFast[k]) * 0.75;
      else if (!fastFrozen) noiseFast[k] = Math.min(ps[k], Math.max(noise[k], noiseFast[k] * this.riseFastQuiet));
    }

    // --- decision-directed Wiener gain -----------------------------------
    // The first ~300ms the estimator has seen nothing yet (and the person may
    // already be talking), so cap how hard it is allowed to cut.
    const floorSpeech = this.frames < 56 ? Math.max(this.floorSpeech, 0.5) : this.floorSpeech;
    const floorNoise = this.frames < 56 ? Math.max(this.floorNoise, 0.5) : this.floorNoise;
    const a = this.ddAlpha, bias = this.bias, g = this.gTmp, prev2 = this.prev2;
    // While speech is present the fast tracker is not allowed to raise the noise
    // floor on voice bins; it only deepens suppression in pauses and noise-only
    // steps. This keeps the voice natural (passes the long-sentence floor) while
    // still cleaning the gaps harder than the single-tracker engine did.
    const useFast = !this.speech;
    for (let k = 0; k <= half; k++) {
      const combinedNoise = useFast ? Math.max(noise[k], noiseFast[k] * 0.9) : noise[k];
      const nk = combinedNoise * bias;
      const gamma = y2[k] / nk;
      const xi = a * prev2[k] / nk + (1 - a) * Math.max(gamma - 1, 0);
      // Soft speech-presence proxy: low xi bins are probably background, high
      // xi bins are probably voice partials. It shapes both the floor and the
      // over-subtraction strength, giving deeper pauses without a robotic voice.
      const spp = xi / (xi + 0.45);
      const floor = floorNoise + (floorSpeech - floorNoise) * spp;
      const betaEff = this.beta + (this.betaMax - this.beta) * (1 - spp);
      g[k] = Math.max(floor, xi / (betaEff + xi));
    }
    // light smoothing over frequency and time: this is what removes the
    // random "bubbling" (musical noise) plain spectral subtraction leaves.
    const gs = this.gain;
    for (let k = 0; k <= half; k++) {
      const lo = g[k > 0 ? k - 1 : 0], hi = g[k < half ? k + 1 : half];
      const t = 0.25 * lo + 0.5 * g[k] + 0.25 * hi;
      gs[k] += (t - gs[k]) * (t > gs[k] ? 0.85 : 0.45);   // open fast on a word onset, close a little slower
      const G = gs[k];
      re[k] *= G; im[k] *= G;
      prev2[k] = y2[k] * G * G;
      if (k > 0 && k < half) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }

    fftInPlace(re, im, true);
    const ring = this.outRing, rlen = ring.length, scale = this.olaScale;
    for (let i = 0; i < N; i++) ring[(this.outWrite + i) % rlen] += re[i] * this.win[i] * scale;
    this.outWrite = (this.outWrite + this.H) % rlen;
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    if (!input) { output.fill(0); return true; }
    if (this._bypass) { output.set(input); return true; }
    const N = this.N, rlen = this.outRing.length;
    for (let i = 0; i < input.length; i++) {
      this.inRing[this.writePtr] = input[i];
      this.writePtr = (this.writePtr + 1) % N;
      this.totalIn++;
      if (this.totalIn >= N && (this.totalIn - N) % this.H === 0) {
        for (let k = 0; k < N; k++) this.frame[k] = this.inRing[(this.writePtr + k) % N];
        this.processFrame();
      }
      if (this.totalIn > N) {
        output[i] = this.outRing[this.outRead];
        this.outRing[this.outRead] = 0;
        this.outRead = (this.outRead + 1) % rlen;
      } else {
        output[i] = 0; // ~21ms startup latency: a silent lead-in, never a dropped word
      }
    }
    if (this._liveCall && typeof currentTime === 'number') {
      // currentTime only advances per 128-frame quantum, so per-call timing would
      // read 0. Report a once-a-second heartbeat instead: proof the node is running.
      this._mFrames++;
      if (!this._mLast || currentTime - this._mLast > 1) {
        this.port.postMessage({ type: 'metrics', quanta: this._mFrames, bypass: this._bypass });
        this._mLast = currentTime; this._mFrames = 0;
      }
    }
    return true;
  }
}
registerProcessor('wisp-spectral-gate', SpectralGateProcessor);

/* Envelope follower for the split-band de-esser. Takes the already-isolated
   sibilant band as input and outputs an audio-rate control signal (always
   <= 0) meant to be connected straight into a peaking BiquadFilterNode's
   `.gain` AudioParam, so the cut only engages exactly when sibilance is
   actually present. */
class DeesserEnvelopeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.threshold = o.threshold ?? 0.02;
    this.maxCutDb = o.maxCutDb ?? 9;
    this.env = 0;
  }
  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    if (!input) { output.fill(0); return true; }
    for (let i = 0; i < input.length; i++) {
      const rect = Math.abs(input[i]);
      this.env += (rect - this.env) * (rect > this.env ? 0.5 : 0.05); // fast attack, slower release
      const over = Math.max(0, this.env - this.threshold);
      output[i] = -Math.min(this.maxCutDb, Math.sqrt(over * 40) * this.maxCutDb);
    }
    return true;
  }
}
registerProcessor('wisp-deesser-envelope', DeesserEnvelopeProcessor);

/* Automatic gain control that only ever reacts to SPEECH. The previous
   version chased a 26ms level estimate and happily applied its maximum gain
   to the silence between words, which lifted exactly the noise the denoiser
   had just removed. Now: an 80ms level detector, gain moves only while the
   level says someone is talking (fast down, slow up), holds/relaxes toward
   unity in pauses, and the limiter is transparent below its knee. */
class LoudnessLimiterProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.targetRms = o.targetRms ?? 0.09;
    this.maxGain = o.maxGain ?? 6;
    this.minGain = o.minGain ?? 0.4;
    this.speechFloor = o.speechFloor ?? 0.015;      // RMS below this is a pause, not speech
    this.detCoef = 1 - Math.exp(-1 / (0.08 * SR));
    this.atkCoef = 1 - Math.exp(-1 / (0.012 * SR));
    this.relCoef = 1 - Math.exp(-1 / (0.45 * SR));
    this.idleCoef = 1 - Math.exp(-1 / (3 * SR));
    this.pow = 0;
    this.gain = 1;
  }
  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    if (!input) { output.fill(0); return true; }
    const knee = 0.7, room = 1 - knee;
    for (let i = 0; i < input.length; i++) {
      const s = input[i];
      this.pow += (s * s - this.pow) * this.detCoef;
      const level = Math.sqrt(this.pow);
      if (level > this.speechFloor) {
        const want = Math.max(this.minGain, Math.min(this.maxGain, this.targetRms / level));
        this.gain += (want - this.gain) * (want < this.gain ? this.atkCoef : this.relCoef);
      } else {
        this.gain += (1 - this.gain) * this.idleCoef;
      }
      const y = s * this.gain, ay = Math.abs(y);
      // transparent below the knee, smooth tanh shoulder above it: never a hard clip
      output[i] = ay <= knee ? y : Math.sign(y) * (knee + room * Math.tanh((ay - knee) / room));
    }
    return true;
  }
}
registerProcessor('wisp-loudness-limiter', LoudnessLimiterProcessor);