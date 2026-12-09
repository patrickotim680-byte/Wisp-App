const $ = s => document.querySelector(s);
const log = m => { $('#log').textContent = m; };
const SR = 48000;
const rms = x => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); };
const mean = x => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i]; return s / Math.max(1, x.length); };

async function decode(ctx, file) { const b = await file.arrayBuffer(); const a = await ctx.decodeAudioData(b); return a.getChannelData(0).slice(); }
function fit(n, len) { const o = new Float32Array(len); for (let i = 0; i < len; i++) o[i] = n[i % n.length]; return o; }
function mix(clean, noise, snr) {
  const n = clean.length, c = clean.slice(0, n), rn = fit(noise, n);
  const scale = (rms(c) / Math.pow(10, snr / 20)) / (rms(rn) || 1e-9);
  const m = new Float32Array(n), sn = new Float32Array(n);
  for (let i = 0; i < n; i++) { sn[i] = rn[i] * scale; m[i] = Math.max(-1, Math.min(1, c[i] + sn[i])); }
  return { clean: c, noise: sn, mixed: m };
}
function siSdr(ref, est) {
  const n = Math.min(ref.length, est.length), rm = mean(ref.slice(0, n)), em = mean(est.slice(0, n));
  let dot = 0, re = 0;
  for (let i = 0; i < n; i++) { const r = ref[i] - rm, e = est[i] - em; dot += e * r; re += r * r; }
  const a = dot / Math.max(re, 1e-12); let t = 0, no = 0;
  for (let i = 0; i < n; i++) { const tg = a * (ref[i] - rm), rs = (est[i] - em) - tg; t += tg * tg; no += rs * rs; }
  return 10 * Math.log10(Math.max(t, 1e-12) / Math.max(no, 1e-12));
}
function segSnr(ref, est, f = 480) {
  const n = Math.min(ref.length, est.length), v = [];
  for (let i = 0; i + f <= n; i += f) { let sg = 0, er = 0; for (let j = 0; j < f; j++) { const r = ref[i + j], e = est[i + j] - r; sg += r * r; er += e * e; } if (sg > 1e-8) v.push(Math.max(-10, Math.min(35, 10 * Math.log10(sg / Math.max(er, 1e-12))))); }
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}
function wav(x) {
  const b = new ArrayBuffer(44 + x.length * 2), v = new DataView(b);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, x.length * 2, true);
  let o = 44; for (let i = 0; i < x.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
  return new Blob([b], { type: 'audio/wav' });
}
async function run(samples) {
  const ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('../../js/voice-worklet.js');
  const buf = ctx.createBuffer(1, samples.length, SR); buf.copyToChannel(samples, 0);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const node = new AudioWorkletNode(ctx, 'wisp-spectral-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { strength: 0.85, liveCall: true } });
  const dest = ctx.createMediaStreamDestination(); const rec = new MediaRecorder(dest.stream); const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  src.connect(node); node.connect(dest);
  const done = new Promise(r => { rec.onstop = r; src.onended = () => setTimeout(() => rec.stop(), 250); });
  rec.start(); src.start(); await done;
  const arr = await new Blob(chunks).arrayBuffer(); const dec = await ctx.decodeAudioData(arr);
  await ctx.close(); return dec.getChannelData(0).slice(0, samples.length);
}
$('#run').onclick = async () => {
  const cf = $('#clean').files[0], nf = $('#noise').files[0], snr = +$('#snr').value;
  if (!cf || !nf) return log('Pick both files.');
  log('Decoding…');
  let ctx = new AudioContext({ sampleRate: SR });
  const clean = await decode(ctx, cf), noise = await decode(ctx, nf); await ctx.close();
  const mx = mix(clean, noise, snr);
  log('Running denoiser…');
  const t0 = performance.now(); const out = await run(mx.mixed); const el = performance.now() - t0;
  log('Running null tests…');
  const cleanOut = await run(mx.clean); const noiseOut = await run(mx.noise.slice(0, mx.clean.length));
  let sd = 0; const nn = Math.min(clean.length, cleanOut.length);
  for (let i = 0; i < nn; i++) { const d = cleanOut[i] - clean[i]; sd += d * d; }
  const cleanDelta = Math.sqrt(sd / Math.max(1, nn));
  const atten = 20 * Math.log10((rms(mx.noise) + 1e-9) / (rms(noiseOut) + 1e-9));
  $('#na').src = URL.createObjectURL(wav(mx.mixed));
  $('#oa').src = URL.createObjectURL(wav(out));
  const sb = siSdr(mx.clean, mx.mixed), sa = siSdr(mx.clean, out);
  const gb = segSnr(mx.clean, mx.mixed), ga = segSnr(mx.clean, out);
  log(JSON.stringify({
    snrDb: snr, durationSec: +(mx.clean.length / SR).toFixed(2),
    processingMs: +el.toFixed(1), realTimeFactor: +(el / (mx.clean.length / SR * 1000)).toFixed(3),
    siSdrBefore: +sb.toFixed(2), siSdrAfter: +sa.toFixed(2), siSdrImprovement: +(sa - sb).toFixed(2),
    segSnrBefore: +gb.toFixed(2), segSnrAfter: +ga.toFixed(2), segSnrImprovement: +(ga - gb).toFixed(2),
    nullTest_cleanDeltaRms: +cleanDelta.toFixed(4), nullTest_cleanPass: cleanDelta < 0.08,
    nullTest_noiseAttenuationDb: +atten.toFixed(2), nullTest_noisePass: atten > 3,
    pass: { siSdrImproves: sa > sb, segSnrImproves: ga > gb, cleanKept: cleanDelta < 0.08, noiseReduced: atten > 3, fasterThanRealtime: el < (mx.clean.length / SR * 1000) },
  }, null, 2));
};
