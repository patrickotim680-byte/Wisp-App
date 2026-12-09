// Live-call microphone denoising for Wisp.
//
// Sits in the real WebRTC send path:
//   raw mic stream -> AudioWorklet (wisp-spectral-gate) -> MediaStreamDestination -> RTCPeerConnection
//
// The caller sends outputStream's track, so the REMOTE peer hears the cleaned
// audio, not just the local monitor. If AudioWorklet is unavailable or init
// fails, it returns a passthrough that hands back the raw track unchanged, so
// a call never breaks because of denoising.
//
// It reuses the existing `wisp-spectral-gate` processor already shipped in
// js/voice-worklet.js (STFT + minimum-statistics noise tracking + Wiener gain),
// the same DSP Wisp already uses for voice notes. No model binaries required.

const WORKLET_URL = new URL('./voice-worklet.js', import.meta.url);
const PROCESSOR = 'wisp-spectral-gate';

const hasWorklet = () =>
  !!(window.AudioContext || window.webkitAudioContext) && !!window.AudioWorkletNode;

function passthrough(inputStream, reason) {
  const out = new MediaStream();
  const a = inputStream.getAudioTracks()[0];
  if (a) out.addTrack(a);
  for (const v of inputStream.getVideoTracks()) out.addTrack(v);
  return {
    inputStream, outputStream: out, active: false, enabled: false, reason,
    setEnabled() {}, setStrength() {}, async close() {},
  };
}

export function callDenoiserAvailable() { return hasWorklet(); }

export async function createCallDenoiser(inputStream, opts = {}) {
  const { enabled = true, strength = 0.85, onstatus = () => {}, onmetrics = () => {} } = opts;
  const rawTrack = inputStream.getAudioTracks()[0] || null;

  if (!rawTrack)       { onstatus({ ok: false, active: false, reason: 'no-audio-track' });        return passthrough(inputStream, 'no-audio-track'); }
  if (!enabled)        { onstatus({ ok: true,  active: false, reason: 'disabled' });               return passthrough(inputStream, 'disabled'); }
  if (!hasWorklet())   { onstatus({ ok: false, active: false, reason: 'audio-worklet-unavailable' }); return passthrough(inputStream, 'audio-worklet-unavailable'); }

  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx({ latencyHint: 'interactive' });

  try {
    await ctx.audioWorklet.addModule(WORKLET_URL);
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});

    const source = ctx.createMediaStreamSource(new MediaStream([rawTrack]));
    const node = new AudioWorkletNode(ctx, PROCESSOR, {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      processorOptions: { strength, liveCall: true },
    });
    const dest = ctx.createMediaStreamDestination();
    source.connect(node); node.connect(dest);

    const outTrack = dest.stream.getAudioTracks()[0];
    outTrack.enabled = rawTrack.enabled;
    rawTrack.addEventListener('ended', () => { try { outTrack.stop(); } catch {} }, { once: true });

    const outputStream = new MediaStream([outTrack]);
    for (const v of inputStream.getVideoTracks()) outputStream.addTrack(v);

    node.port.onmessage = e => {
      const m = e.data || {};
      if (m.type === 'metrics') onmetrics(m);
      if (m.type === 'status')  onstatus(m);
    };

    let liveEnabled = true;
    onstatus({ ok: true, active: true, sampleRate: ctx.sampleRate, inputTrack: rawTrack.id, outputTrack: outTrack.id });

    return {
      inputStream, outputStream, context: ctx, node,
      inputTrack: rawTrack, outputTrack: outTrack,
      active: true, enabled: true, reason: null,
      setEnabled(next) {
        liveEnabled = !!next;
        this.enabled = liveEnabled; this.active = liveEnabled;
        outTrack.enabled = rawTrack.enabled;
        node.port.postMessage({ type: 'set-enabled', enabled: liveEnabled });
        onstatus({ ok: true, active: liveEnabled });
      },
      setStrength(v) {
        node.port.postMessage({ type: 'set-strength', strength: Math.max(0, Math.min(1, +v || 0)) });
      },
      async close() {
        this.active = false;
        try { node.port.postMessage({ type: 'close' }); } catch {}
        try { source.disconnect(); } catch {}
        try { node.disconnect(); } catch {}
        try { outTrack.stop(); } catch {}
        try { await ctx.close(); } catch {}
      },
    };
  } catch (err) {
    console.warn('Wisp call denoiser unavailable; using raw mic', err);
    try { await ctx.close(); } catch {}
    onstatus({ ok: false, active: false, reason: err?.message || 'denoiser-init-failed' });
    return passthrough(inputStream, err?.message || 'denoiser-init-failed');
  }
}

export function syncDenoiserTrack(rawStream, procStream) {
  const r = rawStream?.getAudioTracks?.()[0];
  const o = procStream?.getAudioTracks?.()[0];
  if (r && o) o.enabled = r.enabled;
}

export function denoiserDebug(rawStream, procStream, d) {
  const r = rawStream?.getAudioTracks?.()[0] || null;
  const o = procStream?.getAudioTracks?.()[0] || null;
  return {
    denoiserActive: !!d?.active, denoiserEnabled: !!d?.enabled, denoiserReason: d?.reason || null,
    rawTrackId: r?.id || null, outputTrackId: o?.id || null,
    rawEnabled: r?.enabled ?? null, outputEnabled: o?.enabled ?? null,
    rawReadyState: r?.readyState || null, outputReadyState: o?.readyState || null,
  };
}
