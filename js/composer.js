import { sb, rpc, ins, upd } from './db.js';
import { S, person, on } from './state.js';
import { $, h, clear, toast, oops, modal, closeModal, promptBox, popMenu, uuid, dur, debounce, icon, initials } from './util.js';
import { stageFile, uploadStaged } from './media.js';
import { sealBody } from './crypto.js';
import { renderThread } from './thread.js';
import { unlockKeysInteractive } from './auth.js';
import { enqueue } from './outbox.js';
import { isSlowNetwork, isNetworkError, isOnline } from './net.js';
import { buildVoiceGraph, getVoiceProfile, setVoiceProfile, VOICE_PROFILES } from './voice-dsp.js';

const input = () => $('#input');

/* ── sending ──────────────────────────────────────────────────────────── */
export async function send() {
  const chat = S.chat;
  if (!chat) return;
  const text = input().value.trim();
  if (!text && !S.pending.length) return;

  const staged = S.pending.splice(0);
  input().value = ''; autosize(); syncComposer();
  const reply = S.replyTo?.id || null;
  S.replyTo = null; $('#reply-chip').hidden = true;
  renderAttachRow();

  try {
    if (staged.length) {
      // Each attachment's upload was already kicked off back when it was
      // attached (media.js's beginUpload, via stageFile); here we just wait
      // on whichever ones aren't done yet. Running these concurrently
      // (instead of the old one-file-at-a-time loop) matters when someone
      // sends several files at once — their uploads overlap instead of
      // queuing behind each other on top of their own internal chunking.
      // `extra` is stamped onto each upload's durable record right now, at
      // the moment of actually sending, so a tab-kill after this point still
      // lets resumePendingUploads() finish both the transfer and the send.
      await Promise.all(staged.map((item, i) => {
        const msgBase = {
          kind: item.kind, body: i === 0 ? (text || item.caption || null) : (item.caption || null),
          reply_to: i === 0 ? reply : null, view_once: !!item.viewOnce,
        };
        // Everything resumePendingUploads() would need to finish this send
        // from scratch on next boot, if the tab doesn't survive to see the
        // upload complete itself. (No `thumb` — a resumed video attachment
        // may briefly lack its poster frame; thumbUrl() already falls back
        // to the full attachment, so the UI degrades gracefully.)
        const attachmentMeta = {
          bucket: item.bucket, path: item.path, name: item.name,
          mime: item.blob.type || 'application/octet-stream', size: item.blob.size,
          w: item.w || null, h: item.h || null, duration: item.duration || null,
          waveform: item.waveform || null, noise_level: item.noiseLevel || null,
        };
        return uploadStaged(chat.chat_id, item, { msgBase, attachmentMeta, chatId: chat.chat_id })
          .then(att => pushMessage({ ...msgBase, attachment: att }));
      }));
    } else {
      await pushMessage({ kind: 'text', body: text, reply_to: reply });
    }
  } catch (e) { oops(e); }
}

export async function pushMessage(base, targetChat = S.chat) {
  const chat = targetChat;
  const clientId = uuid();
  // The chat on screen is not always the chat the message belongs to (a voice
  // note finishing after you navigated away). Only touch the visible thread,
  // member list and encryption context when they really are this chat's.
  const inView = S.chat?.chat_id === chat.chat_id;

  // broadcast list: fan out to individual DMs so replies stay private
  if (chat.type === 'broadcast') {
    if (!inView) throw new Error('Open the broadcast list to send to it.');
    const targets = S.members.filter(m => m.user_id !== S.me.id).map(m => m.user_id);
    for (const uid of targets) {
      const dm = await rpc('get_or_create_dm', { p_other: uid });
      await ins('messages', { ...base, chat_id: dm, sender_id: S.me.id, client_id: uuid() });
    }
    await ins('messages', {
      chat_id: chat.chat_id, sender_id: S.me.id, kind: 'system',
      body: `Broadcast to ${targets.length}: ${(base.body || '[media]').slice(0, 80)}`,
    });
    toast(`Sent to ${targets.length} chats.`);
    return;
  }

  let row = { ...base, chat_id: chat.chat_id, sender_id: S.me.id, client_id: clientId };

  if (chat.e2ee && row.body) {
    if (!inView) throw new Error('Open this encrypted chat to send to it.');
    if (!S.keys && !await unlockKeysInteractive()) return toast('Encryption key locked, message not sent.', true);
    const memberIds = S.members.map(m => m.user_id);
    let sealed;
    try { sealed = await sealBody(chat.chat_id, memberIds, row.body); }
    catch (e) {
      if (!isNetworkError(e) && isOnline()) throw e;
      if (!input().value) { input().value = base.body; autosize(); syncComposer(); } // don't lose the text
      return toast('Offline: your encrypted message is still in the box. Send it when you reconnect.', true);
    }
    const { cipher, iv } = sealed;
    row = { ...row, cipher, iv, body: null };
  }

  // optimistic bubble
  const temp = { ...row, id: 'tmp-' + clientId, created_at: new Date().toISOString(), pendingSend: true, body: base.body };
  if (inView) { S.msgs.push(temp); renderThread(true); }

  try {
    const [saved] = await ins('messages', row);
    if (inView && S.chat?.chat_id === chat.chat_id) {
      const i = S.msgs.findIndex(m => m.id === temp.id);
      if (i >= 0) S.msgs[i] = { ...saved, body: base.body ?? saved.body };
      renderThread(false);
    }
  } catch (e) {
    // 42501 here is most often a stale access token (tab was backgrounded
    // long enough that autoRefreshToken's timer missed its window — see
    // startPresence() in auth.js) rather than a genuine permission problem.
    // One refresh-and-retry resolves that case silently; anything else
    // (actually blocked, actually removed, actually admin-only, or a dead
    // refresh token) still fails the retry and falls through to the normal
    // error handling below, unchanged.
    if (e?.code === '42501') {
      try {
        const { data } = await sb.auth.refreshSession();
        if (data?.session) {
          const [saved] = await ins('messages', row);
          if (inView && S.chat?.chat_id === chat.chat_id) {
            const i = S.msgs.findIndex(m => m.id === temp.id);
            if (i >= 0) S.msgs[i] = { ...saved, body: base.body ?? saved.body };
            renderThread(false);
          }
          return;
        }
      } catch { /* fall through to the original error below */ }
    }
    // A network failure here (timeout, dropped connection — the normal
    // weather on 2G) is not a reason to lose the message: queue it in the
    // durable outbox, which retries with backoff and survives a reload, and
    // let the bubble's own "!" (tap to retry immediately) carry the bad
    // news instead of a toast. A definite server rejection (RLS, bad
    // payload) retries the same way and will keep failing — the person
    // still sees it as failed, just without an extra popup for something
    // that may well resolve itself in a few seconds.
    // No network is not a failure: keep the clock until it goes out.
    temp.pendingSend = isNetworkError(e); temp.failed = !temp.pendingSend;
    if (inView && S.chat?.chat_id === chat.chat_id) renderThread(false);
    enqueue(temp.id, base.body, row);
  }
}

/* ── typing ───────────────────────────────────────────────────────────── */
// Skipped entirely on a slow/metered connection: it's a cosmetic nicety that
// costs a round trip per keystroke-burst, and on 2G that round trip competes
// with the message itself for the one thing that actually matters getting
// through quickly.
const ping = debounce(() => { if (S.chat && !isSlowNetwork()) rpc('set_typing', { p_chat: S.chat.chat_id }).catch(() => {}); }, 900);

function autosize() {
  const el = input();
  el.style.height = 'auto';
  el.style.height = Math.min(180, el.scrollHeight) + 'px';
}

/* One rule decides which of the two trailing buttons exists: an empty
   composer offers the microphone, a composer with something in it offers
   send. Both live in the markup and CSS swaps them, so there is no layout
   shift and no second glyph competing for the same job. */
export function syncComposer() {
  const main = $('.composer-main');
  if (!main) return;
  const armed = !!input().value.trim() || S.pending.length > 0;
  main.classList.toggle('has-draft', armed);
}

/* ── attachments ──────────────────────────────────────────────────────── */
export function renderAttachRow() {
  const row = $('#attach-row');
  row.hidden = !S.pending.length;
  clear(row);
  S.pending.forEach(item => {
    const thumb = h('div', { class: 'attach-thumb' + (item.viewOnce ? ' once' : '') },
      item.previewUrl ? h('img', { src: item.previewUrl, alt: '' })
        : h('div', { class: 'doc-glyph', style: { width: '100%', height: '100%' } }, (item.name.split('.').pop() || '?').toUpperCase()),
      h('button', { title: 'Remove', onclick: () => { S.pending = S.pending.filter(x => x !== item); renderAttachRow(); } }, '✕'));
    if (item.kind === 'image' || item.kind === 'video') {
      thumb.onclick = () => {
        item.viewOnce = !item.viewOnce;
        thumb.classList.toggle('once', item.viewOnce);
        toast(item.viewOnce ? 'View once on' : 'View once off');
      };
      thumb.title = 'Tap to make it view-once';
    }
    row.append(thumb);
  });
  if (S.pending.length) row.append(h('small', { class: 'hint' }, 'Tap a photo for view once'));
  syncComposer();
}

async function pickFiles(accept, capture) {
  const el = $('#file-input');
  el.accept = accept || '';
  if (capture) el.setAttribute('capture', capture); else el.removeAttribute('capture');
  el.click();
}

function attachMenu(e) {
  popMenu([
    { label: 'Photos & videos', icon: 'm-photo', onclick: () => pickFiles('image/*,video/*') },
    { label: 'Camera', icon: 'm-camera', onclick: () => pickFiles('image/*', 'environment') },
    { label: 'Document', icon: 'm-doc', onclick: () => pickFiles('') },
    { sep: true },
    { label: 'Location', icon: 'm-pin', onclick: shareLocation },
    { label: 'Contact card', icon: 'm-person', onclick: shareContact },
    { label: 'Poll', icon: 'm-poll', onclick: createPoll },
    { sep: true },
    { label: 'Schedule this message', icon: 'm-schedule', onclick: scheduleDialog },
  ], { anchor: e.currentTarget, title: 'Attach' });
}

async function shareLocation() {
  if (!navigator.geolocation) return toast('No geolocation in this browser.', true);
  const live = await new Promise(res => modal(h('h3', { class: 'display' }, 'Share location'),
    h('div', { class: 'stack' },
      h('button', { class: 'btn', onclick: () => { closeModal(); res(0); } }, 'Send current pin'),
      h('button', { class: 'btn', onclick: () => { closeModal(); res(15); } }, 'Live for 15 minutes'),
      h('button', { class: 'btn', onclick: () => { closeModal(); res(60); } }, 'Live for 1 hour'))));
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lng } = pos.coords;
    const expires = live ? new Date(Date.now() + live * 60000).toISOString() : null;
    await pushMessage({ kind: 'location', meta: { lat, lng, live: !!live, expires_at: expires } });
    const m = S.msgs.at(-1);
    if (!m?.id || String(m.id).startsWith('tmp-')) return;
    await ins('live_locations', { message_id: m.id, lat, lng, live: !!live, expires_at: expires });
    if (live) {
      const watch = navigator.geolocation.watchPosition(async p => {
        try { await upd('live_locations', { lat: p.coords.latitude, lng: p.coords.longitude, updated_at: new Date().toISOString() }, { message_id: m.id }); } catch {}
      }, () => {}, { enableHighAccuracy: true });
      setTimeout(() => navigator.geolocation.clearWatch(watch), live * 60000);
      toast(`Live location on for ${live} min.`);
    }
  }, e => toast(e.message, true), { enableHighAccuracy: true });
}

async function shareContact() {
  const q = await promptBox('Share a contact', { label: 'Search name or email' });
  if (!q) return;
  const rows = await rpc('search_people', { p_query: q });
  if (!rows.length) return toast('Nobody matched.', true);
  modal(h('h3', { class: 'display' }, 'Pick a contact'), h('div', { class: 'stack' },
    rows.map(r => h('button', {
      class: 'btn', onclick: async () => {
        closeModal();
        await pushMessage({ kind: 'contact', meta: { name: r.display_name, user_id: r.id } });
      },
    }, r.display_name))));
}

async function createPoll() {
  const qIn = h('input', { placeholder: 'Question' });
  const opts = [h('input', { placeholder: 'Option 1' }), h('input', { placeholder: 'Option 2' })];
  const box = h('div', { class: 'stack' }, ...opts);
  const multi = h('input', { type: 'checkbox' });
  modal(h('h3', { class: 'display' }, 'New poll'), h('label', {}, 'Question', qIn), box,
    h('button', { class: 'btn small ghost', onclick: () => { const i = h('input', { placeholder: 'Option ' + (opts.length + 1) }); opts.push(i); box.append(i); } }, '+ Option'),
    h('label', { class: 'member' }, multi, 'Allow multiple answers'),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Cancel'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          const labels = opts.map(i => i.value.trim()).filter(Boolean);
          if (!qIn.value.trim() || labels.length < 2) return toast('Need a question and two options.', true);
          closeModal();
          try {
            const [m] = await ins('messages', {
              chat_id: S.chat.chat_id, sender_id: S.me.id, kind: 'poll',
              body: qIn.value.trim(), meta: { question: qIn.value.trim() },
            });
            const [poll] = await ins('polls', { message_id: m.id, question: qIn.value.trim(), multi: multi.checked });
            await ins('poll_options', labels.map((label, position) => ({ poll_id: poll.id, label, position })));
            renderThread(true);
          } catch (err) { oops(err); }
        },
      }, 'Post')));
}

/* ── voice notes ───────────────────────────────────────────────────────────
   The microphone behaves the way people already expect it to: hold it and
   talk, let go and it sends. A short tap instead locks recording hands-free,
   and while you are holding it, sliding left throws the take away. Releasing
   before the browser has finished granting the microphone is the awkward
   case, so the intent is remembered and applied the moment recording is
   actually live. */
let rec = null;
let preview = null;   // a finished take waiting to be sent: { chatId, chatName, el, audio }
let starting = false;
let pendingRelease = null;
let held = false;
let activeProfile = getVoiceProfile();
// A take that has been left behind in another chat is paused and its strip is
// hidden. The microphone stays open while it waits, so don't wait forever.
const AWAY_LIMIT_MS = 5 * 60 * 1000;

function recUI(state) {
  const strip = $('#rec-strip');
  strip.hidden = state === 'off';
  strip.classList.toggle('is-locked', state === 'locked');
  $('#btn-mic')?.classList.toggle('is-live', state !== 'off');
  const profileBtn = $('#btn-voice-profile');
  if (profileBtn) profileBtn.disabled = state !== 'off';
  const hint = $('#rec-hint');
  if (hint) hint.textContent = state === 'holding' ? 'Release to send · slide left to cancel' : '';
}

/* ── voice profile: Clean Voice / Voice Isolator / Studio Voice ─────────── */
function paintProfileBtn() {
  const btn = $('#btn-voice-profile');
  if (!btn) return;
  const p = VOICE_PROFILES.find(x => x.id === activeProfile) || VOICE_PROFILES[0];
  btn.innerHTML = icon(p.icon, 16);
  btn.title = `${p.label} — tap to change voice profile`;
}
function openProfileMenu(anchor) {
  if (rec) return;
  popMenu(VOICE_PROFILES.map(p => ({
    icon: p.icon, label: p.label, trail: p.blurb, on: p.id === activeProfile,
    onclick: () => { activeProfile = p.id; setVoiceProfile(p.id); paintProfileBtn(); },
  })), { anchor, title: 'Voice profile' });
}

async function startRec() {
  if (rec || starting || preview) return;
  // A recording belongs to the chat it was started in, for its whole life.
  const chatId = S.chat?.chat_id;
  if (!chatId) return;
  const chatName = S.chat.name || 'another chat';
  starting = true;
  try {
    const profileId = activeProfile;
    const stream = await navigator.mediaDevices.getUserMedia({
      // Our own pipeline replaces the browser's noise suppression for the
      // enhanced profiles (running both at once just double-processes and
      // can sound worse); echo cancellation is always worth keeping.
      audio: { echoCancellation: true, noiseSuppression: profileId === 'clean' },
    });
    const graph = await buildVoiceGraph(stream, profileId);
    const { processedStream, cleanup: graphCleanup } = graph;
    const enhanced = processedStream !== stream;
    if (profileId !== 'clean' && !graph.ok) {
      // The enhanced pipeline could not start. The mic was opened with the
      // browser's own suppression off (we expected to replace it), so turn it
      // back on instead of silently recording a completely raw signal.
      try { await stream.getAudioTracks()[0]?.applyConstraints({ noiseSuppression: true }); } catch { /* unsupported */ }
      toast('Noise isolation is not available here. Using standard noise suppression.', true);
    }

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const mr = new MediaRecorder(processedStream, { mimeType });
    const chunks = [], peaks = [];

    // A second, lightweight recorder on the raw mic feed — kept only in
    // memory for the preview's "hear original" comparison, never uploaded,
    // discarded the moment the note is sent, retaken or cancelled.
    let origMr = null, origChunks = null;
    if (enhanced) {
      origChunks = [];
      origMr = new MediaRecorder(stream, { mimeType });
      origMr.ondataavailable = e => origChunks.push(e.data);
    }

    const ownCtx = !graph.context;
    const ctx = graph.context || new AudioContext();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(processedStream).connect(an);
    const buf = new Uint8Array(an.frequencyBinCount);
    const cv = $('#rec-wave');
    const noiseDot = $('#noise-dot');
    if (noiseDot) { noiseDot.className = 'noise-dot'; noiseDot.title = 'Background noise: checking…'; }
    rec = {
      mr, stream, processedStream, graphCleanup, origMr, origChunks, chunks, peaks, ctx, ownCtx,
      chatId, chatName, awayTimer: null,
      t0: Date.now(), pausedAt: 0, pausedTotal: 0, paused: false,
      noiseFloor: 0, noiseLevel: null, noiseSince: 0, profileId,
    };
    recUI(held ? 'holding' : 'locked');
    setPauseUI(false);
    /* Live waveform: slim rounded bars that glide right-to-left, one bar per
       BAR_MS. `peaks` (above) stays the per-frame record that is saved with the
       note; the bars are only the picture of it. Levels attack fast and fall
       slowly so speech reads as a rhythm instead of flicker, and silence is a
       quiet row of dots rather than an empty strip. */
    const BAR_W = 3, GAP = 3, STEP = BAR_W + GAP, BAR_MS = 70;
    const bars = [];
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    let winMax = 0, level = 0, live = 0, frac = 0, wasPaused = false;
    let lastBarAt = performance.now(), cvW = 0, cvH = 0, accent = '#fff', accentAt = 0;
    const pill = (g, x, y, w, hgt) => {
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, w, hgt, w / 2); else g.rect(x, y, w, hgt);
      g.fill();
    };
    const drawWave = (now) => {
      if (!rec.paused) {
        if (wasPaused) { lastBarAt = now - frac * BAR_MS; wasPaused = false; }
        winMax = Math.max(winMax, peaks[peaks.length - 1] || 0);
        live += (winMax - live) * (winMax > live ? 0.6 : 0.18);
        let guard = 0;
        while (now - lastBarAt >= BAR_MS && guard++ < 6) {
          level += (winMax - level) * (winMax > level ? 0.75 : 0.35);
          bars.push(level); winMax = 0; lastBarAt += BAR_MS;
        }
        if (now - lastBarAt >= BAR_MS) lastBarAt = now;
        if (bars.length > 700) bars.splice(0, bars.length - 400);
        frac = Math.min(1, (now - lastBarAt) / BAR_MS);
      } else wasPaused = true;
      const w = cv.clientWidth, hh = cv.clientHeight || 32;
      if (w !== cvW || hh !== cvH) { cvW = w; cvH = hh; cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
      if (now - accentAt > 500) { accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#fff'; accentAt = now; }
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, cvW, cvH);
      const col = rec.paused ? 'rgba(255,255,255,0.45)' : accent;
      const shift = (1 - frac) * STEP;
      const barH = v => BAR_W + (cvH - BAR_W) * Math.pow(Math.min(1, v), 0.62);
      g.fillStyle = col;
      for (let k = 0; ; k++) {
        const x = cvW - BAR_W + shift - (k + 1) * STEP;
        if (x < -BAR_W) break;
        const v = bars[bars.length - 1 - k];
        const bh = barH(v || 0);
        g.globalAlpha = v === undefined ? 0.28 : 1;
        pill(g, x, (cvH - bh) / 2, BAR_W, bh);
      }
      // the bar being "born" at the right edge follows the voice directly
      const lh = barH(live);
      g.globalAlpha = rec.paused ? 1 : 0.35 + 0.65 * frac;
      pill(g, cvW - BAR_W + shift, (cvH - lh) / 2, BAR_W, lh);
      g.globalAlpha = 1;
    };
    const tick = (now = performance.now()) => {
      if (!rec) return;
      if (!rec.paused) {
        an.getByteTimeDomainData(buf);
        let peak = 0, sumSq = 0;
        for (const v of buf) { const s = (v - 128) / 128; peak = Math.max(peak, Math.abs(s)); sumSq += s * s; }
        peaks.push(Math.min(1, peak * 1.6));
        // Ambient noise sits under the voice, in the gaps between words — so
        // the floor should fall to a new quiet moment almost immediately but
        // only rise slowly, otherwise a loud word reads as "the room got
        // noisier" instead of "someone is talking over a quiet room". This
        // reads off the already-enhanced signal, so it reflects what will
        // actually be sent.
        const rms = Math.sqrt(sumSq / buf.length);
        rec.noiseFloor += (rms - rec.noiseFloor) * (rms < rec.noiseFloor ? 0.3 : 0.01);
        const raw = rec.noiseFloor < 0.02 ? 'quiet' : rec.noiseFloor < 0.05 ? 'some' : 'noisy';
        const now = Date.now();
        if (raw !== rec.pendingLevel) { rec.pendingLevel = raw; rec.pendingSince = now; }
        // Require a level to hold for half a second before it's shown, so the
        // dot reports the room, not the last quarter-second of audio.
        if (rec.pendingLevel !== rec.noiseLevel && now - rec.pendingSince > 500) {
          rec.noiseLevel = rec.pendingLevel;
          if (noiseDot) {
            noiseDot.className = 'noise-dot is-' + rec.noiseLevel;
            noiseDot.title = 'Background noise: ' + (
              rec.noiseLevel === 'quiet' ? 'quiet' : rec.noiseLevel === 'some' ? 'some noise' : 'noisy — try a quieter spot');
          }
        }
        $('#rec-time').textContent = dur((Date.now() - rec.t0 - rec.pausedTotal) / 1000);
      }
      if ($('#rec-strip').hidden) { requestAnimationFrame(tick); return; }   // parked in another chat
      drawWave(now);
      requestAnimationFrame(tick);
    };
    mr.ondataavailable = e => chunks.push(e.data);
    mr.start(120);
    origMr?.start(120);
    requestAnimationFrame(tick);
    // The permission prompt can take a while; if you moved on meanwhile, the
    // take is already in the wrong place — park it rather than show it here.
    if (S.chat?.chat_id !== chatId) parkRec();
  } catch (e) {
    pendingRelease = null;
    recUI('off');
    oops(e);
  } finally {
    starting = false;
  }
  if (pendingRelease) { const r = pendingRelease; pendingRelease = null; applyRelease(r); }
}

function applyRelease(kind) {
  if (kind === 'lock') { held = false; recUI('locked'); return; }
  // A quick hold-and-release is the fast "talk and it sends" gesture — kept
  // instant on purpose, same as before. The deliberate Send button in
  // hands-free mode goes through a preview first (see stopRec's `instant`).
  stopRec(kind === 'send', { instant: kind === 'send' });
}
function release(kind) {
  if (!rec) { if (starting) pendingRelease = kind; return; }
  applyRelease(kind);
}

function pauseRec() {
  if (!rec || rec.paused || rec.mr.state === 'inactive') return;
  rec.mr.pause(); rec.origMr?.pause();
  rec.pausedAt = Date.now();
  rec.paused = true;
  setPauseUI(true);
}
function resumeRec() {
  if (!rec || !rec.paused || rec.mr.state === 'inactive') return;
  rec.mr.resume(); rec.origMr?.resume();
  rec.pausedTotal += Date.now() - rec.pausedAt;
  rec.paused = false;
  setPauseUI(false);
}
function toggleRecPause() {
  if (!rec) return;
  rec.paused ? resumeRec() : pauseRec();
}

/* The recorder strip is one shared piece of UI, but a recording is not shared:
   it belongs to one chat. Leaving that chat pauses the take and hides the strip
   (so it can't show up, or be sent, anywhere else); coming back shows it again,
   still paused, exactly where you left it. */
function parkRec() {
  if (!rec) return;
  held = false;
  pauseRec();
  recUI('off');
  if (!rec.awayTimer) {
    const r = rec;
    r.awayTimer = setTimeout(() => {
      if (rec === r && S.chat?.chat_id !== r.chatId) { stopRec(false); toast('Voice note discarded. It was left paused too long.'); }
    }, AWAY_LIMIT_MS);
    toast(`Voice note paused. It is waiting in ${rec.chatName}.`);
  }
}
function onChatChanged(chatId) {
  // A voice note waiting to be sent belongs to the chat it was recorded in:
  // hide the player (and stop its audio) elsewhere, bring it back on return.
  if (preview) {
    const here = preview.chatId === chatId;
    preview.el.hidden = !here;
    if (!here) preview.audio.pause();
    $('#composer')?.classList.toggle('is-previewing', here);
  }
  if (!rec) return;
  if (rec.chatId === chatId) {
    clearTimeout(rec.awayTimer); rec.awayTimer = null;
    recUI('locked');
    setPauseUI(rec.paused);
    return;
  }
  parkRec();
}

function setPauseUI(isPaused) {
  const btn = $('#rec-pause');
  if (btn) { btn.innerHTML = icon(isPaused ? 'play' : 'pause', 16); btn.title = isPaused ? 'Resume' : 'Pause'; }
  $('#rec-dot')?.classList.toggle('paused', isPaused);
}

/* Preview, right where the recording was: after you stop, the recorder bar
   turns into a small player. Play / pause, drag the waveform to rewind or skip,
   flip between the clean take and the untouched original (only when the voice
   profile changed the sound), then Send or throw it away. Resolves 'send' or
   null. The quick hold-and-release gesture still sends instantly and never
   comes through here. */
function showVoicePreview({ enhancedBlob, originalBlob, duration, wave, chatId, chatName }) {
  return new Promise(resolve => {
    const enhancedUrl = URL.createObjectURL(enhancedBlob);
    const originalUrl = originalBlob ? URL.createObjectURL(originalBlob) : null;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = enhancedUrl;
    const total = Math.max(0.1, duration);

    // ── waveform: played bars bright, the rest dim, drag to seek ──
    const BAR_W = 3, GAP = 3, STEP = BAR_W + GAP;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const peakMax = Math.max(0.05, ...wave);
    const cv = h('canvas', {
      class: 'rp-wave', role: 'slider', tabindex: '0', 'aria-label': 'Playback position',
      'aria-valuemin': '0', 'aria-valuemax': String(Math.round(total)), 'aria-valuenow': '0',
    });
    let progress = 0, scrubbing = false, cvW = 0, cvH = 0, accent = '#fff';
    const draw = () => {
      const w = cv.clientWidth, hh = cv.clientHeight || 36;
      if (!w) return;
      if (w !== cvW || hh !== cvH) { cvW = w; cvH = hh; cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#fff'; }
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hh);
      const n = Math.max(1, Math.floor((w + GAP) / STEP));
      const x0 = (w - (n * STEP - GAP)) / 2;
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * wave.length / n), b = Math.max(a + 1, Math.floor((i + 1) * wave.length / n));
        let v = 0;
        for (let k = a; k < b && k < wave.length; k++) v = Math.max(v, wave[k]);
        const bh = BAR_W + (hh - BAR_W) * Math.pow(Math.min(1, v / peakMax), 0.8);
        g.fillStyle = (i + 0.5) / n <= progress ? accent : 'rgba(255,255,255,0.4)';
        g.beginPath();
        if (g.roundRect) g.roundRect(x0 + i * STEP, (hh - bh) / 2, BAR_W, bh, BAR_W / 2); else g.rect(x0 + i * STEP, (hh - bh) / 2, BAR_W, bh);
        g.fill();
      }
    };
    const setProgress = p => {
      progress = Math.min(1, Math.max(0, p));
      cv.setAttribute('aria-valuenow', String(Math.round(progress * total)));
      timeEl.textContent = `${dur(progress * total)} / ${dur(total)}`;
      draw();
    };
    const seekTo = p => {
      setProgress(p);
      try { audio.currentTime = progress * total; } catch { /* metadata not ready yet */ }
    };
    const fromPointer = e => { const r = cv.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
    cv.addEventListener('pointerdown', e => { scrubbing = true; cv.setPointerCapture?.(e.pointerId); seekTo(fromPointer(e)); });
    cv.addEventListener('pointermove', e => { if (scrubbing) seekTo(fromPointer(e)); });
    const endScrub = () => { scrubbing = false; };
    cv.addEventListener('pointerup', endScrub);
    cv.addEventListener('pointercancel', endScrub);
    cv.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); seekTo(progress - 2 / total); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekTo(progress + 2 / total); }
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); }
    });

    // ── transport ──
    const timeEl = h('span', { class: 'rp-time' }, `0:00 / ${dur(total)}`);
    const playBtn = h('button', { class: 'rp-btn rp-play', type: 'button', 'aria-label': 'Play' });
    const paintPlay = () => {
      const playing = !audio.paused;
      playBtn.innerHTML = icon(playing ? 'pause' : 'play', 20);
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    };
    const toggle = () => { audio.paused ? audio.play().catch(() => {}) : audio.pause(); };
    playBtn.onclick = toggle;
    let raf = 0;
    const loop = () => {
      if (!scrubbing) setProgress(audio.currentTime / total);
      raf = audio.paused ? 0 : requestAnimationFrame(loop);
    };
    audio.addEventListener('play', () => { paintPlay(); if (!raf) raf = requestAnimationFrame(loop); });
    audio.addEventListener('pause', paintPlay);
    audio.addEventListener('ended', () => { audio.currentTime = 0; setProgress(0); paintPlay(); });
    paintPlay();

    // ── clean ⇄ original ──
    let hearingOriginal = false, ab = null;
    if (originalUrl) {
      const thumb = h('span', { class: 'rp-ab-thumb', 'aria-hidden': 'true' });
      const mk = (label, orig) => h('button', {
        class: 'rp-ab-opt', type: 'button', 'aria-pressed': String(orig === hearingOriginal),
        onclick: () => {
          if (hearingOriginal === orig) return;
          hearingOriginal = orig;
          const t = audio.currentTime, was = !audio.paused;
          audio.src = orig ? originalUrl : enhancedUrl;
          audio.addEventListener('loadedmetadata', () => {
            try { audio.currentTime = t; } catch { /* ignore */ }
            if (was) audio.play().catch(() => {});
          }, { once: true });
          ab.classList.toggle('is-original', orig);
          ab.querySelectorAll('.rp-ab-opt').forEach(b => b.setAttribute('aria-pressed', String((b === ab.children[orig ? 2 : 1]))));
        },
      }, label);
      ab = h('div', { class: 'rp-ab', role: 'group', 'aria-label': 'Which version to hear' }, thumb, mk('Enhanced', false), mk('Original', true));
    }

    // ── finish ──
    const trash = h('button', { class: 'rp-btn rp-trash', type: 'button', title: 'Discard', 'aria-label': 'Discard voice note' });
    trash.innerHTML = icon('trash', 20);
    const sendBtn = h('button', { class: 'rp-btn rp-send', type: 'button', title: 'Send', 'aria-label': 'Send voice note' });
    sendBtn.innerHTML = icon('send', 20);

    const el = h('div', { class: 'rec-preview' + (ab ? ' has-ab' : ''), role: 'group', 'aria-label': 'Voice note preview' },
      ab
        ? [h('div', { class: 'rp-row' }, playBtn, cv, timeEl),
          h('div', { class: 'rp-row rp-actions' }, trash, ab, sendBtn)]
        : h('div', { class: 'rp-row' }, trash, playBtn, cv, timeEl, sendBtn));

    const composer = $('#composer');
    let done = false;
    const finish = val => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      audio.pause(); audio.removeAttribute('src'); audio.load();
      URL.revokeObjectURL(enhancedUrl);
      if (originalUrl) URL.revokeObjectURL(originalUrl);
      preview = null;
      composer?.classList.remove('is-previewing');
      ro.disconnect();
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 220);
      resolve(val);
    };
    trash.onclick = () => finish(null);
    sendBtn.onclick = () => finish('send');

    const inThisChat = S.chat?.chat_id === chatId;
    el.hidden = !inThisChat;
    composer?.classList.toggle('is-previewing', inThisChat);
    $('#rec-strip')?.after(el);
    preview = { chatId, chatName, el, audio };
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    requestAnimationFrame(draw);
  });
}

async function stopRec(sendIt, { instant = false } = {}) {
  if (!rec) return;
  const {
    mr, stream, processedStream, graphCleanup, origMr, origChunks, chunks, peaks,
    t0, ctx, ownCtx, pausedTotal, paused, pausedAt, noiseLevel, chatId, awayTimer,
  } = rec;
  clearTimeout(awayTimer);
  rec = null;
  held = false;
  recUI('off');
  const finalPausedTotal = pausedTotal + (paused ? Date.now() - pausedAt : 0);
  await Promise.all([
    new Promise(r => { if (mr.state === 'inactive') return r(); mr.onstop = r; mr.stop(); }),
    origMr ? new Promise(r => { if (origMr.state === 'inactive') return r(); origMr.onstop = r; origMr.stop(); }) : null,
  ].filter(Boolean));
  stream.getTracks().forEach(t => t.stop());
  if (processedStream !== stream) processedStream.getTracks().forEach(t => t.stop());
  if (ownCtx) { try { ctx.close(); } catch { /* ignore */ } }
  graphCleanup();
  if (!sendIt) return;
  const duration = (Date.now() - t0 - finalPausedTotal) / 1000;
  if (duration < 0.4) return toast('Too short — hold the mic a moment longer.');
  const blob = new Blob(chunks, { type: mr.mimeType });
  const step = Math.max(1, Math.floor(peaks.length / 48));
  const wave = [];
  for (let i = 0; i < peaks.length; i += step) wave.push(+peaks.slice(i, i + step).reduce((a, b) => Math.max(a, b), 0).toFixed(2));

  if (!instant) {
    const originalBlob = origMr ? new Blob(origChunks, { type: origMr.mimeType }) : null;
    const action = await showVoicePreview({ enhancedBlob: blob, originalBlob, duration, wave, chatId, chatName: S.chats.find(c => c.chat_id === chatId)?.name || 'another chat' });
    if (action !== 'send') { toast('Discarded.'); return; }
  }
  // Always the chat it was recorded in, never whichever one happens to be open.
  const targetChat = S.chats.find(c => c.chat_id === chatId) || (S.chat?.chat_id === chatId ? S.chat : null);
  if (!targetChat) return toast('That chat is no longer available. Voice note discarded.', true);
  try {
    const item = { kind: 'voice', blob, name: 'voice.webm', duration, waveform: wave, noiseLevel };
    const att = await uploadStaged(chatId, item, {
      chatId, msgBase: { kind: 'voice' },
      attachmentMeta: { bucket: 'voice', name: item.name, mime: blob.type, size: blob.size, duration, waveform: wave, noise_level: noiseLevel },
    });
    await pushMessage({ kind: 'voice', attachment: att }, targetChat);
  } catch (e) { oops(e); }
}

function wireMic() {
  const mic = $('#btn-mic');
  let downAt = 0, sx = 0, cancelled = false;
  mic.addEventListener('pointerdown', e => {
    if (!S.chat) return;
    if (rec && rec.chatId !== S.chat.chat_id) {   // a take is parked in another chat
      e.preventDefault();
      toast(`A voice note is paused in ${rec.chatName}. Finish or discard it there first.`);
      return;
    }
    if (preview) {                               // a finished take is waiting to be sent
      e.preventDefault();
      toast(`A voice note is waiting in ${preview.chatName}. Send or discard it there first.`);
      return;
    }
    if (rec || starting) return;                 // already going, hands-free
    e.preventDefault();
    mic.setPointerCapture?.(e.pointerId);
    downAt = Date.now(); sx = e.clientX; cancelled = false; held = true;
    recUI('holding');
    startRec();
  });
  mic.addEventListener('pointermove', e => {
    if (!held || cancelled) return;
    if (e.clientX - sx < -70) { cancelled = true; held = false; release('cancel'); toast('Discarded.'); }
  });
  const up = () => {
    if (!held) return;
    const ms = Date.now() - downAt;
    held = false;
    if (cancelled) return;
    release(ms < 420 ? 'lock' : 'send');
    if (ms < 420) toast('Recording hands-free. Send or discard when you are done.');
  };
  mic.addEventListener('pointerup', up);
  mic.addEventListener('pointercancel', () => { if (held) { held = false; if (!cancelled) release('cancel'); } });
}

function mentionUI() {
  const el = input(), pop = $('#mention-pop');
  const upto = el.value.slice(0, el.selectionStart);
  const m = /@(\w*)$/.exec(upto);
  if (!m || S.chat?.type === 'dm') { pop.hidden = true; return; }
  const q = m[1].toLowerCase();
  const cands = S.members.filter(x => x.user_id !== S.me.id)
    .map(x => person(x.user_id)).filter(p => p && p.display_name.toLowerCase().replace(/\s/g, '').includes(q)).slice(0, 6);
  if (!cands.length) { pop.hidden = true; return; }
  pop.hidden = false;
  clear(pop).append(cands.map(p => h('button', {
    onclick: () => {
      const handle = p.display_name.replace(/\s/g, '');
      el.value = el.value.slice(0, el.selectionStart - m[1].length - 1) + '@' + handle + ' ' + el.value.slice(el.selectionStart);
      pop.hidden = true; el.focus(); autosize(); syncComposer();
    },
  }, h('div', { class: 'av', style: { width: '24px', height: '24px', fontSize: '10px' } }, initials(p.display_name)), p.display_name)));
}

/* ── scheduled send ───────────────────────────────────────────────────── */
export function scheduleDialog() {
  const text = input().value.trim();
  const when = h('input', { type: 'datetime-local', value: new Date(Date.now() + 3600e3 - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) });
  const rep = h('select', {}, h('option', { value: '' }, 'Once'), h('option', { value: 'daily' }, 'Daily'),
    h('option', { value: 'weekdays' }, 'Weekdays'), h('option', { value: 'weekly' }, 'Weekly'));
  const body = h('textarea', { rows: 3 }); body.value = text;
  modal(h('h3', { class: 'display' }, 'Schedule this message'),
    h('p', { class: 'hint' }, 'Only you can see this message until it is sent.'),
    h('label', {}, 'Message', body), h('label', {}, 'Send at', when), h('label', {}, 'Repeat', rep),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Cancel'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          if (!body.value.trim()) return toast('Nothing to schedule.', true);
          try {
            await ins('scheduled_messages', {
              chat_id: S.chat.chat_id, sender_id: S.me.id, kind: 'text',
              body: body.value.trim(), send_at: new Date(when.value).toISOString(),
              recurrence: rep.value || null,
            });
            closeModal(); input().value = ''; autosize(); syncComposer(); toast('Scheduled.');
          } catch (e) { oops(e); }
        },
      }, 'Schedule')));
}

export function mountComposer() {
  const el = input();
  el.addEventListener('input', () => { autosize(); syncComposer(); ping(); mentionUI(); });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    if (e.key === 'Escape') { S.replyTo = null; $('#reply-chip').hidden = true; $('#mention-pop').hidden = true; }
  });
  $('#btn-send').onclick = send;
  $('#btn-attach').onclick = attachMenu;
  wireMic();
  $('#rec-pause').onclick = toggleRecPause;
  $('#rec-send').onclick = () => stopRec(true, { instant: false });
  $('#rec-cancel').onclick = () => stopRec(false);
  paintProfileBtn();
  on('chat:changed', onChatChanged);
  $('#btn-voice-profile')?.addEventListener('click', e => openProfileMenu(e.currentTarget));
  syncComposer();

  $('#file-input').onchange = async e => {
    for (const f of e.target.files) { const item = await stageFile(f); if (item) S.pending.push(item); }
    e.target.value = '';
    renderAttachRow();
  };
  const thread = $('#thread');
  thread.addEventListener('dragover', e => { e.preventDefault(); });
  thread.addEventListener('drop', async e => {
    e.preventDefault();
    for (const f of e.dataTransfer.files) { const item = await stageFile(f); if (item) S.pending.push(item); }
    renderAttachRow();
  });
  document.addEventListener('paste', async e => {
    if (!S.chat) return;
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    for (const f of files) { const item = await stageFile(f); if (item) S.pending.push(item); }
    renderAttachRow();
  });
}
