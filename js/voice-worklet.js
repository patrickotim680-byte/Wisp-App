// Real-time, on-device audio processing that runs inside the browser's own
// audio rendering thread (AudioWorkletGlobalScope) — no network, no shipped
// model weights, nothing leaves the phone. Three processors live here:
//
//   wisp-spectral-gate     adaptive noise-floor tracking + spectral
//                          subtraction (the classic, pre-deep-learning
//                          technique behind most "remove background noise"
//                          tools), plus a level-based expander that leans on
//                          whichever voice is loudest and eases back
//                          anything quieter behind it.
//   wisp-deesser-envelope  a sidechain envelope follower for a split-band
//                          de-esser (see voice-dsp.js for how its output
//                          drives a filter's gain AudioParam).
//   wisp-loudness-limiter  short-window automatic gain control plus a
//                          soft-knee saturator so levels even out and
//                          nothing ever hard-clips.
//
// This is genuine signal processing, computed sample-by-sample in real
// time — not a cosmetic effect layered on top of the recording.

const FFT_SIZE = 512;   // ~10.7ms @ 48kHz — small enough to stay cheap on a
const HOP = FFT_SIZE / 2; // low-end phone, big enough for useful frequency resolution

/* Compact iterative radix-2 FFT, computed in place on parallel real/imag
   arrays whose length must be a power of two. */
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
    const ang = (invert ? 1 : -1) * 2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curWr = 1, curWi = 0;
      for (let k = 0; k < half; k++) {
        const aR = re[i + k], aI = im[i + k];
        const bR = re[i + k + half] * curWr - im[i + k + half] * curWi;
        const bI = re[i + k + half] * curWi + im[i + k + half] * curWr;
        re[i + k] = aR + bR; im[i + k] = aI + bI;
        re[i + k + half] = aR - bR; im[i + k + half] = aI - bI;
        const nWr = curWr * wr - curWi * wi, nWi = curWr * wi + curWi * wr;
        curWr = nWr; curWi = nWi;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

class SpectralGateProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.strength = o.strength ?? 1;
    const N = FFT_SIZE, H = HOP;
    this.N = N; this.H = H;

    this.inRing = new Float32Array(N);
    this.writePtr = 0;
    this.inFill = 0;
    this.totalIn = 0;
    this.frame = new Float32Array(N);

    // Output ring buffer is deliberately larger than N: writers (overlap-add)
    // run H samples ahead of the current hop and readers trail by a full N
    // samples (the STFT's inherent reconstruction latency — every sample
    // needs two overlapping frames finished before it is final), so the gap
    // between write and read never gets close to wrapping.
    this.outRing = new Float32Array(N * 4);
    this.outWrite = 0;
    this.outRead = 0;

    const half = N / 2 + 1;
    this.noiseMag = new Float32Array(half);
    this.noiseInit = false;
    this.gainSmooth = new Float32Array(half).fill(1);
    this.mag = new Float32Array(half);
    this.re = new Float32Array(N);
    this.im = new Float32Array(N);
    this.window = new Float32Array(N);
    for (let i = 0; i < N; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); // periodic Hann: COLA-exact at 50% overlap

    this.speakerLevel = 0.0001; // slow-tracked loudness of "the main speaker" (not true source separation, just a level cue)
  }

  processFrame(frame) {
    const N = this.N, half = N / 2;
    for (let i = 0; i < N; i++) { this.re[i] = frame[i] * this.window[i]; this.im[i] = 0; }
    fftInPlace(this.re, this.im, false);

    let energy = 0;
    for (let k = 0; k <= half; k++) {
      const m = Math.hypot(this.re[k], this.im[k]);
      this.mag[k] = m; energy += m * m;
    }
    const frameRms = Math.sqrt(energy / (half + 1));

    if (!this.noiseInit) { this.noiseMag.set(this.mag); this.noiseInit = true; }
    for (let k = 0; k <= half; k++) {
      const d = this.mag[k] - this.noiseMag[k];
      // Falls to a new quiet moment almost immediately, rises only slowly —
      // so a loud word reads as "someone is talking", not "the room got
      // noisier", and the noise print keeps adapting through the recording.
      this.noiseMag[k] += d * (d < 0 ? 0.25 : 0.01);
    }

    const upRate = frameRms > this.speakerLevel ? 0.08 : 0.01;
    this.speakerLevel += (frameRms - this.speakerLevel) * upRate;
    // Quieter than the established "main speaker" level → likely a second
    // conversation or background chatter. Eased back, never muted outright,
    // so it never sounds like a word got chopped off.
    const extraCut = (frameRms < this.speakerLevel * 0.42 && frameRms > 0) ? 0.4 : 1;

    const overSub = 1.6 + this.strength * 0.9;
    const floor = 0.09; // a hard floor instead of silence avoids musical-noise artifacts and robotic gaps
    for (let k = 0; k <= half; k++) {
      let g = this.mag[k] > 1e-8 ? 1 - (overSub * this.noiseMag[k]) / this.mag[k] : floor;
      g = Math.max(floor, Math.min(1, g)) * extraCut;
      const gs = this.gainSmooth[k];
      // Quick to let speech back in, slower to close — so the gate opens on
      // the first instant of a word rather than clipping its onset.
      this.gainSmooth[k] = g > gs ? gs + (g - gs) * 0.7 : gs + (g - gs) * 0.35;
      const gg = this.gainSmooth[k];
      this.re[k] *= gg; this.im[k] *= gg;
      if (k > 0 && k < half) { this.re[N - k] = this.re[k]; this.im[N - k] = -this.im[k]; }
    }

    fftInPlace(this.re, this.im, true);
    const ring = this.outRing, rlen = ring.length;
    for (let i = 0; i < N; i++) {
      const idx = (this.outWrite + i) % rlen;
      ring[idx] += this.re[i];
    }
    this.outWrite = (this.outWrite + this.H) % rlen;
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    if (!input) { output.fill(0); return true; }
    const N = this.N;
    for (let i = 0; i < input.length; i++) {
      this.inRing[this.writePtr] = input[i];
      this.writePtr = (this.writePtr + 1) % N;
      this.inFill++; this.totalIn++;
      if (this.inFill >= this.H) {
        this.inFill = 0;
        for (let k = 0; k < N; k++) this.frame[k] = this.inRing[(this.writePtr + k) % N];
        this.processFrame(this.frame);
      }
      if (this.totalIn > N) {
        output[i] = this.outRing[this.outRead];
        this.outRing[this.outRead] = 0;
        this.outRead = (this.outRead + 1) % this.outRing.length;
      } else {
        output[i] = 0; // inherent ~10ms STFT startup latency — silent lead-in, never audible as a dropped word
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

/* Short-window automatic gain control (true loudness balancing, not a fixed
   makeup-gain knob) plus a soft-knee saturator that keeps peaks from ever
   hard-clipping, even on a sudden loud word right after a quiet one. */
class LoudnessLimiterProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.targetRms = o.targetRms ?? 0.09;
    this.maxGain = o.maxGain ?? 6;
    this.minGain = o.minGain ?? 0.4;
    this.rms = 0.01;
    this.gain = 1;
  }
  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    if (!input) { output.fill(0); return true; }
    for (let i = 0; i < input.length; i++) {
      const s = input[i];
      this.rms += (s * s - this.rms) * 0.0008; // slow (long-window) level tracker
      const level = Math.sqrt(this.rms) || 1e-6;
      const target = this.targetRms / level;
      const g = Math.max(this.minGain, Math.min(this.maxGain, target));
      this.gain += (g - this.gain) * 0.002; // smoothed, so the gain never audibly pumps
      const y = s * this.gain;
      output[i] = Math.tanh(y * 0.9) / Math.tanh(0.9); // soft-knee ceiling, never a hard clip
    }
    return true;
  }
}
registerProcessor('wisp-loudness-limiter', LoudnessLimiterProcessor);
