// Offline regression test for the denoiser + AGC in js/voice-worklet.js.
// Runs the real AudioWorklet processors in Node on synthetic speech + noise
// (harmonic "voice" with syllable gaps; white + rumble + 120 Hz hum) and
// asserts what a listener cares about: noise really drops in the gaps, the
// voice keeps its level, the start of a take survives, the cleaner re-adapts
// when the room gets louder, and the AGC does not boost the pauses.
//
//   node tests/voice/dsp.test.mjs            (tests ../../js/voice-worklet.js)
//   JS_DIR=/path/to/js node tests/voice/dsp.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 48000;
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(path.resolve(process.env.JS_DIR || path.join(here, '../../js')), 'voice-worklet.js'), 'utf8');
const registry = {};
class AudioWorkletProcessor { constructor() { this.port = { postMessage() {} }; } }
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', src)(AudioWorkletProcessor, (n, c) => { registry[n] = c; }, SR);

function run(name, opts, input) {
  const p = new registry[name]({ processorOptions: opts });
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 128) {
    const o = new Float32Array(Math.min(128, input.length - i));
    p.process([[input.subarray(i, i + 128)]], [[o]]);
    out.set(o, i);
  }
  return out;
}
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

function speech(seconds, on) {
  const n = seconds * SR, x = new Float32Array(n), env = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR; env[i] = on(t);
    const f0 = 130 + 25 * Math.sin(2 * Math.PI * 0.7 * t); ph += 2 * Math.PI * f0 / SR;
    let s = 0;
    for (let h = 1; h <= 30 && f0 * h <= 7000; h++) {
      const f = f0 * h;
      s += (Math.exp(-(((f - 700) / 500) ** 2)) + 0.7 * Math.exp(-(((f - 1800) / 700) ** 2)) + 0.3 * Math.exp(-(((f - 3200) / 900) ** 2))) / h * Math.sin(h * ph);
    }
    x[i] = s * env[i];
  }
  let e = 0, c = 0; for (let i = 0; i < n; i++) if (env[i]) { e += x[i] ** 2; c++; }
  const g = 0.1 / Math.sqrt(e / c); for (let i = 0; i < n; i++) x[i] *= g;
  return { x, env };
}
function noise(n, rms) {
  const w = new Float32Array(n); let lp = 0;
  for (let i = 0; i < n; i++) { const wn = gauss(); lp += (wn - lp) * 0.05; w[i] = wn * 0.6 + lp * 2.5 + Math.sin(2 * Math.PI * 120 * i / SR) * 0.4; }
  let e = 0; for (const v of w) e += v * v; const g = rms / Math.sqrt(e / n); for (let i = 0; i < n; i++) w[i] *= g;
  return w;
}
const db = v => 10 * Math.log10(v + 1e-20);

function scenario({ seconds, on, noiseRms, stepAt, stepFactor = 1, measureFrom = 1 }) {
  seed = 12345;
  const { x: clean, env } = speech(seconds, on);
  const nz = noise(clean.length, noiseRms);
  if (stepAt) for (let i = stepAt * SR; i < nz.length; i++) nz[i] *= stepFactor;
  const noisy = clean.map((v, i) => v + nz[i]);
  const out = run('wisp-spectral-gate', { strength: 1 }, noisy);
  let lag = 0, bv = -Infinity;                       // find the filter's latency
  for (let l = 0; l <= 2000; l++) { let s = 0; for (let i = SR; i < SR + 20000; i++) s += clean[i] * out[i + l]; if (s > bv) { bv = s; lag = l; } }
  const M0 = measureFrom * SR, inPause = i => env[i] === 0 && env[Math.max(0, i - 4000)] === 0;
  let pi = 0, po = 0, num = 0, den = 0, a0 = 0, b0 = 0;
  for (let i = M0; i < clean.length - lag; i++) if (inPause(i)) { pi += noisy[i] ** 2; po += out[i + lag] ** 2; }
  for (let i = SR; i < clean.length - lag; i++) if (env[i]) { num += clean[i] * out[i + lag]; den += clean[i] ** 2; }
  for (let i = 0; i < 0.3 * SR; i++) { a0 += clean[i] ** 2; b0 += out[i + lag] ** 2; }
  const agc = run('wisp-loudness-limiter', { targetRms: 0.09, maxGain: 6, minGain: 0.4 }, out);
  let ai = 0, ao = 0;
  for (let i = M0; i < clean.length; i++) if (inPause(i)) { ai += out[i] ** 2; ao += agc[i] ** 2; }
  return {
    pauseReductionDb: db(pi) - db(po),
    speechLevelDb: 20 * Math.log10(num / den),
    onsetLevelDb: db(b0) - db(a0),
    agcPauseBoostDb: db(ao) - db(ai),
  };
}

const syll = t => (t % 0.65) < 0.4 ? 1 : 0;
const R = {
  quiet: scenario({ seconds: 8, on: syll, noiseRms: 0.03 }),
  loud: scenario({ seconds: 8, on: syll, noiseRms: 0.06 }),
  step: scenario({ seconds: 10, on: syll, noiseRms: 0.02, stepAt: 4, stepFactor: 3, measureFrom: 6 }),
  long: scenario({ seconds: 12, on: t => (t % 3.8) < 3.5 ? 1 : 0, noiseRms: 0.03 }),
};
console.table(Object.fromEntries(Object.entries(R).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, +b.toFixed(1)]))])));

// These are established regression floors from the last verified main-branch
// engine, not hoped-for performance claims. A quality improvement must first
// pass these without damaging speech; stronger limits are only committed after
// an executed benchmark records reproducible values.
let failed = 0;
const expect = (name, ok) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failed++; };
expect('quiet room: pauses cleaned by >= 17 dB', R.quiet.pauseReductionDb >= 17);
expect('quiet room: voice keeps its level (>= -4 dB)', R.quiet.speechLevelDb >= -4);
expect('quiet room: start of the take survives (>= -8 dB)', R.quiet.onsetLevelDb >= -8);
expect('loud room: pauses cleaned by >= 18 dB', R.loud.pauseReductionDb >= 18);
expect('loud room: voice keeps its level (>= -8 dB)', R.loud.speechLevelDb >= -8);
expect('room gets 3x louder: re-adapts, >= 12 dB in later pauses', R.step.pauseReductionDb >= 12);
expect('long sentences: voice not eaten (>= -6 dB)', R.long.speechLevelDb >= -6);
expect('long sentences: pauses cleaned by >= 17 dB', R.long.pauseReductionDb >= 17);
expect('AGC never lifts pause noise by more than 8 dB', Object.values(R).every(r => r.agcPauseBoostDb <= 8));
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall DSP checks passed');
