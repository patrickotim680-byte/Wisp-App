import { audio, playTrack, isCurrent, watch, RING, setRing } from './player.js';
import { openAgentScreen } from './agent-screen.js';
import { pushLayer, popLayer } from './nav.js';
import { sb, rpc, ins, del } from './db.js';
import { person, S, nameOf } from './state.js';
import { avatarData, $, h, clear, linkify, mdLite, firstUrl, clock, dayLabel, dur, bytes, initials, toast, oops, modal, closeModal, confirmBox, promptBox, iconEl, debounce } from './util.js';
import { attUrl, thumbUrl } from './media.js';
import { openMediaViewer } from './gallery.js';
import { openBody } from './crypto.js';
import { getCachedThread, setCachedThread, getMemThread } from './cache.js';
import { openCallDetails } from './calls.js';
import { isSlowNetwork, isOnline } from './net.js';

// Smaller history pages on a slow/metered connection: the point of opening a
// chat is to see the last few texts right away, not to pull 80 rows
// (attachments, reactions metadata and all) before the first one can paint.
// loadOlder() still works exactly the same way, just asks for less per trip.
const pageSize = () => isSlowNetwork() ? 25 : 80;

// Every column messages actually has *except* search_tsv: that one is a
// generated (stored) tsvector — effectively a second, indexable copy of
// `body` — kept only for the in-chat search feature. select('*') ships it to
// the client on every single row, on every page load, i.e. the client
// downloads a redundant encoding of text it already has, for every message,
// forever. It's never read anywhere in this file (or anywhere client-side:
// search goes through the server-side `search_tsv` index, not a client
// copy). Naming columns explicitly instead of '*' is the fix.
export const MSG_COLS = 'id, chat_id, sender_id, kind, body, cipher, iv, attachment, meta, reply_to, ' +
  'forwarded_from, client_id, view_once, edited_at, deleted_all, pinned_at, pinned_by, expires_at, created_at';

let atBottom = true;
let unseenBelow = 0;

function paintJumpPill() {
  const el = $('#jump-new');
  el.classList.toggle('show', unseenBelow > 0);
  $('#jump-new-count').textContent = unseenBelow > 1 ? `${unseenBelow} new` : 'New messages';
}

// Exported so openChat() can reset the counter when switching conversations
// — a pill left over from the chat you just left makes no sense in the new one.
export function resetJumpPill() { unseenBelow = 0; paintJumpPill(); }

// Applies a cached {msgs, status, reacts} payload onto live state without
// rendering — shared by openChat() (synchronous, from the in-memory layer)
// and loadMessages() below (from disk/network), so both go through the
// same merge logic. Returns whether there was anything to apply.
export function applyCachedThread(payload) {
  if (!payload) return false;
  S.msgs = payload.msgs;
  // Saved chat context, used only while nothing fresher has arrived.
  if (payload.members?.length && !S.members.length) S.members = payload.members;
  (payload.people || []).forEach(p => { if (!S.people.has(p.id)) S.people.set(p.id, p); });
  mergeRows(S.status, payload.status, (a, b) => a.user_id === b.user_id);
  mergeRows(S.reacts, payload.reacts, (a, b) => a.user_id === b.user_id && a.emoji === b.emoji);
  S.msgsReady = true;
  return true;
}

export async function loadMessages() {
  const chatId = S.chat.chat_id;

  // openChat() already paints the in-memory cache synchronously before this
  // even runs (see chats.js) — this call mainly covers the case where this
  // chat hasn't been touched yet this session and only disk has it.
  const cached = await getCachedThread(chatId);
  if (cached && S.chat?.chat_id === chatId && applyCachedThread(cached)) {
    renderThread(true);
    renderPinStrip();
  }

  const { data, error } = await sb.from('messages')
    .select(MSG_COLS).eq('chat_id', chatId).order('created_at', { ascending: false }).limit(pageSize());
  // The user may have switched to a different chat while this was in flight.
  // Applying a late response for a chat that's no longer open is exactly how
  // one conversation's messages end up showing under another one's name.
  if (S.chat?.chat_id !== chatId) return;
  if (error) {
    // We already showed the cached copy, so a flaky connection isn't a dead
    // end — only surface the error if there was nothing to fall back on.
    // Note S.msgsReady stays false here if there was no cache either: a
    // failed fetch hasn't confirmed anything, so it shouldn't get to claim
    // "No messages yet" — that's a definite statement about a chat we
    // actually just failed to check.
    if (!cached) return oops(error);
    return;
  }
  S.msgs = data.reverse();
  await hydrate(S.msgs);
  if (S.chat?.chat_id !== chatId) return;
  S.msgsReady = true;
  renderThread(true);
  renderPinStrip();
}

function mergeRows(map, rows, sameKey) {
  (rows || []).forEach(r => {
    const arr = map.get(r.message_id) || [];
    if (!arr.some(x => sameKey(x, r))) map.set(r.message_id, [...arr, r]);
  });
}

// Scrolling fires many times a second: only one page may load at once, and a
// chat whose history is used up is not asked again.
let olderBusy = false;
const historyDone = new Set();
export async function loadOlder() {
  if (olderBusy || !S.msgs.length || historyDone.has(S.chat.chat_id)) return;
  const chatId = S.chat.chat_id;
  const oldest = S.msgs[0].created_at;
  olderBusy = true;
  try {
    const { data, error } = await sb.from('messages').select(MSG_COLS).eq('chat_id', chatId)
      .lt('created_at', oldest).order('created_at', { ascending: false }).limit(pageSize());
    if (S.chat?.chat_id !== chatId || error || !data) return;
    if (!data.length) { historyDone.add(chatId); return; }
    await hydrate(data);
    // the chat may have been switched or reloaded while we were waiting
    if (S.chat?.chat_id !== chatId || S.msgs[0]?.created_at !== oldest) return;
    S.msgs = [...data.reverse(), ...S.msgs];
    // keep whatever is on screen exactly where it is
    const thread = $('#thread');
    const height = thread.scrollHeight, top = thread.scrollTop;
    renderThread(false);
    thread.scrollTop = top + thread.scrollHeight - height;
  } finally {
    olderBusy = false;
  }
}

async function hydrate(msgs) {
  const ids = msgs.map(m => m.id);
  if (!ids.length) return;
  const [st, rx] = await Promise.all([
    sb.from('message_status').select('*').in('message_id', ids),
    sb.from('reactions').select('*').in('message_id', ids),
  ]);
  (st.data || []).forEach(r => {
    const arr = S.status.get(r.message_id) || [];
    S.status.set(r.message_id, [...arr.filter(x => x.user_id !== r.user_id), r]);
  });
  (rx.data || []).forEach(r => {
    const arr = S.reacts.get(r.message_id) || [];
    S.reacts.set(r.message_id, [...arr.filter(x => !(x.user_id === r.user_id && x.emoji === r.emoji)), r]);
  });
  if (S.chat?.e2ee) for (const m of msgs) if (m.cipher) m.body = await openBody(m.chat_id, m.cipher, m.iv) ?? null;
}

export async function appendMessage(m) {
  // realtime echo of a message we sent optimistically: swap it in place
  const tmp = m.client_id ? S.msgs.findIndex(x => x.client_id === m.client_id) : -1;
  if (tmp >= 0) { S.msgs[tmp] = { ...S.msgs[tmp], ...m, pendingSend: false }; await hydrate([m]); return renderThread(false); }
  S.msgs.push(m);
  await hydrate([m]);
  const wasBottom = atBottom;
  if (!wasBottom && m.sender_id !== S.me.id) { unseenBelow++; paintJumpPill(); }
  renderThread(wasBottom);
}

export function patchStatus({ new: r }) {
  if (!r?.message_id) return;
  const arr = S.status.get(r.message_id) || [];
  S.status.set(r.message_id, [...arr.filter(x => x.user_id !== r.user_id), r]);
  const el = document.querySelector(`[data-mid="${r.message_id}"] .ticks`);
  if (el) { const m = S.msgs.find(x => x.id === r.message_id); if (m) el.replaceWith(ticks(m)); }
}
export function patchReaction({ new: r, old, eventType }) {
  const id = r?.message_id || old?.message_id;
  if (!id) return;
  const arr = S.reacts.get(id) || [];
  S.reacts.set(id, eventType === 'DELETE'
    ? arr.filter(x => !(x.user_id === old.user_id && x.emoji === old.emoji))
    : [...arr.filter(x => !(x.user_id === r.user_id && x.emoji === r.emoji)), r]);
  renderThread(false);
}

function ticks(m) {
  const wrap = h('span', { class: 'ticks' });
  if (m.sender_id !== S.me.id) return wrap;
  if (m.pendingSend) { wrap.textContent = '◌'; return wrap; }
  if (m.failed) {
    // Not a dead end: this message is sitting in the durable outbox and
    // will retry itself on a backoff timer, but tapping the "!" jumps the
    // queue instead of waiting. Dynamic import avoids a static import cycle
    // (outbox.js dynamic-imports this module back, to re-render on
    // success/failure) — same pattern already used elsewhere in this app
    // for one-off cross-module calls (see chats.js's chatMenu()).
    wrap.textContent = '!'; wrap.style.color = 'var(--danger)'; wrap.title = 'Not sent — tap to retry now';
    wrap.style.cursor = 'pointer';
    wrap.onclick = e => { e.stopPropagation(); import('./outbox.js').then(({ retryNow }) => retryNow(m.client_id)); };
    return wrap;
  }
  const rows = S.status.get(m.id) || [];
  const others = rows.length;
  if (!others) { wrap.textContent = '✓'; return wrap; }
  const read = rows.filter(r => r.read_at).length;
  const delivered = rows.filter(r => r.delivered_at).length;
  if (read === others) { wrap.textContent = '✓✓'; wrap.classList.add('read'); }
  else if (delivered === others) wrap.textContent = '✓✓';
  else wrap.textContent = '✓';
  wrap.title = `delivered ${delivered}/${others} · read ${read}/${others}`;
  return wrap;
}

// Debounced so a burst of updates (hydrate, reactions, ticks) writes to disk
// once, not once per change. Runs off of renderThread so every path that
// mutates the thread — send, receive, edit, react, delete — keeps the local
// cache current with zero extra call sites to remember.
const saveCache = debounce(() => {
  const c = S.chat;
  if (!c) return;
  const real = S.msgs.filter(m => !String(m.id).startsWith('tmp-'));
  const ids = real.map(m => m.id);
  // Members, their profiles and stars are saved with the thread so an
  // offline open still shows names and avatars. Until this chat's own context
  // has loaded, keep what was saved before instead of overwriting it with [].
  const prev = getMemThread(c.chat_id), ctx = S.members.length > 0;
  setCachedThread(c.chat_id, {
    msgs: real,
    status: ids.flatMap(id => S.status.get(id) || []),
    reacts: ids.flatMap(id => S.reacts.get(id) || []),
    members: ctx ? S.members : prev?.members || [],
    people: ctx ? S.members.map(m => S.people.get(m.user_id)).filter(Boolean) : prev?.people || [],
    starred: ctx ? ids.filter(id => S.starred.has(id)) : prev?.starred || [],
    bookmarked: ctx ? ids.filter(id => S.bookmarked.has(id)) : prev?.bookmarked || [],
    at: Date.now(),
  });
}, 350);

export function renderThread(scroll = true) {
  const thread = $('#thread');
  if (!S.chat) return;
  // Only write to disk once cache-or-network has actually confirmed S.msgs —
  // otherwise the very first render of a cold-cache chat (S.msgs still []
  // from the reset in openChat()) would debounce-save an "empty" snapshot
  // over whatever real history disk already had, for the brief moment
  // before the real data lands.
  if (S.msgsReady) saveCache();
  clear(thread);
  let lastDay = '', lastSender = null;
  const visible = S.msgs.filter(m => !m.hiddenLocal);
  visible.forEach(m => {
    const day = dayLabel(m.created_at);
    if (day !== lastDay) { thread.append(h('div', { class: 'day-sep' }, day)); lastDay = day; lastSender = null; }
    if (m.kind === 'system') { thread.append(h('div', { class: 'sys' }, m.body)); lastSender = null; return; }
    thread.append(bubble(m, lastSender !== m.sender_id));
    lastSender = m.sender_id;
  });
  // "No messages yet" is only shown once that's actually been confirmed —
  // by cache or network — for this chat. Before that, S.msgs is just the
  // blank slate openChat() resets it to; asserting it's empty and then
  // swapping in real history a moment later is exactly the "reloads every
  // time" flash this is meant to avoid. Show nothing rather than a wrong
  // answer.
  if (!visible.length && S.msgsReady) thread.append(h('div', { class: 'empty' },
    h('p', {}, 'No messages yet'), h('p', { class: 'hint' }, 'Say something.')));
  if (scroll) requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; });
  renderPinStrip();
}

/* Swipe a message to the right to reply to it — the gesture every chat app
   trained people on. Touch/pen only (a mouse already has the hover toolbar).
   A drag only counts as a swipe once it is clearly more horizontal than
   vertical, so scrolling the thread is never hijacked; touch-action: pan-y on
   .msg (styles.css) is what lets the browser hand us the horizontal moves. */
const SWIPE_ARM = 44;     // px of pull at which release will trigger the reply
const SWIPE_MAX = 72;     // the bubble never travels further than this
function attachSwipeReply(wrap, m) {
  if (m.deleted_all) return;
  const cue = h('span', { class: 'swipe-cue', 'aria-hidden': 'true' }, iconEl('reply', 18));
  wrap.append(cue);
  let sx = 0, sy = 0, id = null, mode = 'idle', armed = false, swallow = false;

  let backTimer = null;
  const reset = () => {
    // Glide back: swipe-back keeps the transform rule alive while --pull eases
    // to 0, then everything is removed so a resting message carries no transform
    // (one compositing layer per message in a long thread is not free).
    wrap.classList.remove('swiping', 'armed');
    wrap.classList.add('swipe-back');
    wrap.style.setProperty('--pull', '0px');
    wrap.style.setProperty('--swipe-p', '0');
    clearTimeout(backTimer);
    backTimer = setTimeout(() => {
      wrap.classList.remove('swipe-back');
      wrap.style.removeProperty('--pull');
      wrap.style.removeProperty('--swipe-p');
    }, 260);
    mode = 'idle'; armed = false; id = null;
  };

  wrap.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || S.selection.size || e.target.closest('button, a, input, video, audio')) return;
    sx = e.clientX; sy = e.clientY; id = e.pointerId; mode = 'pending'; armed = false;
  }, { passive: true });

  wrap.addEventListener('pointermove', e => {
    if (e.pointerId !== id || mode === 'idle' || mode === 'ignore') return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (mode === 'pending') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      // Leftwards, or more vertical than horizontal: that is scrolling.
      if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) { mode = 'ignore'; return; }
      mode = 'swipe';
      clearTimeout(backTimer);
      wrap.classList.remove('swipe-back');
      wrap.classList.add('swiping');
      try { wrap.setPointerCapture(id); } catch { /* pointer already gone */ }
    }
    const pull = Math.max(0, Math.min(SWIPE_MAX, dx * 0.6));
    wrap.style.setProperty('--pull', pull + 'px');
    wrap.style.setProperty('--swipe-p', String(Math.min(1, pull / SWIPE_ARM)));
    const nowArmed = pull >= SWIPE_ARM;
    if (nowArmed && !armed) { try { navigator.vibrate?.(10); } catch { /* not everywhere */ } }
    armed = nowArmed;
    wrap.classList.toggle('armed', armed);
  }, { passive: true });

  const finish = fire => {
    const wasSwipe = mode === 'swipe';
    const shouldReply = fire && armed;
    reset();
    if (wasSwipe) swallow = true;      // the tap that follows a drag is not a tap
    if (shouldReply) setReply(m);
  };
  wrap.addEventListener('pointerup', e => { if (e.pointerId === id) finish(true); }, { passive: true });
  wrap.addEventListener('pointercancel', e => { if (e.pointerId === id) finish(false); }, { passive: true });
  wrap.addEventListener('click', e => {
    if (!swallow) return;
    swallow = false; e.stopPropagation(); e.preventDefault();
  }, true);
}

function bubble(m, showAuthor) {
  const out = (m.kind === 'call' && m.meta?.caller_id ? m.meta.caller_id : m.sender_id) === S.me.id;
  const selected = S.selection.has(m.id);
  const wrap = h('div', {
    class: `msg ${out ? 'out' : 'in'}${selected ? ' sel' : ''}`,
    dataset: { mid: m.id },
    tabindex: '0',
    onclick: e => {
      if (S.selection.size) { e.preventDefault(); toggleSelect(m.id); return; }
      if (m.deleted_all || String(getSelection?.() || '')) return;
      // taps on things that already do something keep doing it
      if (e.target.closest('a, button, input, select, audio, .media, .quote, .react, .doc-row, .call-row, .voice, .preview-card, .viewonce')) return;
      openMsgMenu(m, out, e.currentTarget, { x: e.clientX, y: e.clientY });
    },
    oncontextmenu: e => {
      if (m.deleted_all || S.selection.size) return;
      e.preventDefault();
      openMsgMenu(m, out, e.currentTarget, { x: e.clientX, y: e.clientY });
    },
    onkeydown: e => {
      if (e.target !== e.currentTarget || m.deleted_all) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMsgMenu(m, out, e.currentTarget, {}); }
    },
  });
  if (!out && showAuthor && S.chat.type !== 'dm') wrap.append(h('div', { class: 'msg-author' }, nameOf(m.sender_id)));

  if (!out) wrap.append(h('img', { class: 'msg-av', alt: '', src: person(m.sender_id)?.photo_url || avatarData(nameOf(m.sender_id)) }));

  const bub = h('div', { class: 'bub' + (m.attachment && !m.body ? ' tight' : '') });

  if (m.reply_to) {
    const src = S.msgs.find(x => x.id === m.reply_to);
    bub.append(h('div', {
      class: 'quote', onclick: e => { e.stopPropagation(); jumpTo(m.reply_to); },
    }, h('b', {}, src ? nameOf(src.sender_id) : 'Message'),
      h('span', {}, src ? (src.body || `[${src.kind}]`).slice(0, 120) : 'Jump to message')));
  }
  if (m.forwarded_from) bub.append(h('div', { class: 'hint' }, 'Forwarded'));

  if (m.deleted_all) bub.append(h('i', { class: 'muted' }, 'This message was deleted'));
  else if (m.cipher && !m.body) bub.append(h('i', { class: 'muted' }, '🔐 Encrypted. Unlock your key to read it.'));
  else {
    renderBody(m, bub);
    if (m.body) {
      const url = firstUrl(m.body);
      if (url && !m.attachment) linkPreview(url, bub).catch(() => {});
    }
  }

  const foot = h('div', { class: 'msg-foot' },
    m.edited_at && h('span', {}, 'edited'),
    m.pinned_at && !m.deleted_all && h('span', { class: 'foot-pin', title: 'Pinned' }, iconEl('pin', 11)),
    S.starred.has(m.id) && h('span', {}, '★'),
    S.bookmarked.has(m.id) && h('span', {}, '🔖'),
    h('span', {}, clock(m.created_at)),
    ticks(m));
  bub.append(foot);
  wrap.append(bub);
  attachSwipeReply(wrap, m);

  const rx = S.reacts.get(m.id) || [];
  if (rx.length) {
    const groups = {};
    rx.forEach(r => (groups[r.emoji] = groups[r.emoji] || []).push(r.user_id));
    wrap.append(h('div', { class: 'reacts' }, Object.entries(groups).map(([emoji, users]) =>
      h('button', {
        class: 'react' + (users.includes(S.me.id) ? ' mine' : ''),
        title: users.map(nameOf).join(', '),
        onclick: e => { e.stopPropagation(); react(m.id, emoji); },
      }, emoji, ' ', String(users.length)))));
  }
  return wrap;
}

function renderBody(m, bub) {
  const a = m.attachment;
  if (m.view_once && m.sender_id !== S.me.id) {
    const seen = (m.meta?.viewed_by || []).includes(S.me.id);
    if (seen) return void bub.append(h('div', { class: 'viewonce' }, iconEl('m-once-done', 18), h('span', {}, 'Opened')));
    return void bub.append(h('button', {
      class: 'btn small once-btn', onclick: async e => {
        e.stopPropagation();
        await rpc('mark_view_once_seen', { p_message: m.id });
        const url = await attUrl(a);
        modal(h('h3', { class: 'display' }, 'View once'),
          a.mime?.startsWith('video') ? h('video', { src: url, controls: true, autoplay: true }) : h('img', { src: url }),
          h('p', { class: 'hint' }, 'This closes for good when you dismiss it.'),
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: closeModal }, 'Done')));
      },
    }, iconEl('m-once', 16), h('span', {}, 'View once media')));
  }

  switch (m.kind) {
    case 'image': case 'video': {
      // Reserve the exact footprint before the bytes arrive, so a chat never
      // jumps while thumbnails load, and cap it so a photo is a glance, not a page.
      const isVid = m.kind === 'video';
      const ar = a.w && a.h ? Math.min(1.8, Math.max(1.25, a.w / a.h)) : 1.3;
      const box = h('div', { class: 'media is-loading' + (isVid ? ' is-video' : '') });
      box.style.setProperty('--ar', ar.toFixed(3));
      bub.append(box);
      box.dataset.mediaId = m.id;
      const open = ev => { ev.stopPropagation(); openChatMedia(m); };
      thumbUrl(a).catch(() => null).then(u => {
        if (!u) { box.classList.remove('is-loading'); box.classList.add('is-empty'); return; }
        const img = h('img', { src: u, alt: isVid ? 'Video' : 'Photo', loading: 'lazy', decoding: 'async', onclick: open });
        const ready = () => { box.classList.remove('is-loading'); box.classList.add('is-ready'); };
        img.addEventListener('load', ready, { once: true });
        img.addEventListener('error', ready, { once: true });
        box.append(img);
        if (img.complete) ready();
        if (isVid) box.append(
          h('button', { class: 'play-badge', type: 'button', 'aria-label': 'Play video', onclick: open }, iconEl('play', 18)),
          a.duration ? h('span', { class: 'media-dur' }, dur(a.duration)) : null);
      });
      if (m.body) bub.append(h('div', { class: 'cap', html: linkify(m.body) }));
      break;
    }
    case 'voice': case 'audio':
      // Save the note on this device while there is a connection, so it plays offline later.
      if (a?.path && isOnline() && !isSlowNetwork() && (a.size || 0) <= 5 * 1048576) attUrl(a).catch(() => {});
      voicePlayer(m, bub); break;
    case 'document': {
      const ext = (a.name?.split('.').pop() || 'file').slice(0, 4).toUpperCase();
      const row = h('div', { class: 'doc-row', role: 'button', tabindex: '0', title: a.name },
        h('div', { class: 'doc-glyph' }, ext),
        h('div', { class: 'doc-meta' }, h('span', { class: 'doc-name' }, a.name), h('small', { class: 'hint' }, bytes(a.size || 0))),
        h('span', { class: 'doc-dl', 'aria-hidden': 'true' }, iconEl('download', 16)));
      const openDoc = async e => {
        e.stopPropagation();
        const url = await attUrl(a).catch(() => null);
        if (!url) return toast(isOnline() ? 'That file is not available.' : 'Not downloaded yet. Connect to the internet to open this.');
        if (a.mime === 'application/pdf') {
          modal(h('h3', { class: 'display' }, a.name),
            h('iframe', { src: url, style: { width: '100%', height: '62vh', border: '0', borderRadius: '12px' } }),
            h('div', { class: 'modal-actions' },
              h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, 'Open'),
              h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
        } else window.open(url, '_blank', 'noopener');
      };
      row.onclick = openDoc;
      row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDoc(e); } };
      bub.append(row);
      if (m.body) bub.append(h('div', { class: 'cap', html: linkify(m.body) }));
      break;
    }
    case 'location': {
      const { lat, lng, live, expires_at } = m.meta || {};
      bub.append(h('a', {
        href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`,
        target: '_blank', rel: 'noopener',
      }, live ? '📍 Live location' : '📍 Location', ' · ', `${(+lat).toFixed(4)}, ${(+lng).toFixed(4)}`));
      if (live && expires_at) bub.append(h('div', { class: 'hint' }, new Date(expires_at) > new Date()
        ? `sharing until ${clock(expires_at)}` : 'sharing ended'));
      break;
    }
    case 'contact': {
      const c = m.meta || {};
      bub.append(h('div', {},
        h('div', { class: 'doc-row' }, h('div', { class: 'av' }, initials(c.name)),
          h('div', {}, h('div', {}, c.name), h('small', { class: 'hint' }, c.email || c.phone || ''))),
        c.user_id && h('button', {
          class: 'btn small',
          onclick: async e => { e.stopPropagation(); (await import('./chats.js')).startDm(c.user_id); },
        }, 'Message')));
      break;
    }
    case 'sticker': bub.append(h('div', { style: { fontSize: '54px', lineHeight: '1' } }, m.body)); break;
    case 'poll': pollView(m, bub); break;
    case 'call': {
      // meta.kind is the real source of truth for voice vs video; the body
      // text is only a fallback for call log rows written before meta.kind
      // existed.
      const kind = m.meta?.kind || (m.body?.startsWith('Video') ? 'video' : 'audio');
      const row = h('div', {
        class: 'call-row', onclick: e => {
          e.stopPropagation();
          openCallDetails({
            name: S.chat?.name || 'Call', kind, state: m.meta?.state, duration: m.meta?.duration,
            startedAt: m.created_at, chatId: S.chat?.chat_id, alreadyOpen: true,
          });
        },
      }, iconEl(kind === 'video' ? 'video' : 'call', 16), h('span', {}, m.body));
      bub.append(row);
      break;
    }
    default: {
      const body = m.meta?.screen ? (m.body || '').replace(/^👁\s*/u, '') : m.body || '';   // older live-view messages had an eye
      const text = h('div', { html: (m.meta?.agent ? mdLite : linkify)(body) });
      if (m.meta?.agent && m.meta.screen) {                 // tap an agent's live-view message to watch again
        text.style.cursor = 'pointer';
        text.onclick = e => { e.stopPropagation(); openAgentScreen(m.chat_id); };
      }
      bub.append(text);
    }
  }
}

/* Photos and videos in a chat open in the same fluid viewer as the Media
   gallery, in its bare form: the picture grows out of its bubble, you swipe
   between the chat's other pictures, and a tap or a pull dismisses it. */
const fullMemo = new Map(), thumbMemo = new Map();
const memo = (cache, fn) => r => {
  const k = r.id;
  if (!cache.has(k)) cache.set(k, Promise.resolve().then(() => fn(r.attachment)).catch(() => null)
    .then(u => { if (!u) cache.delete(k); return u; })); // offline answer must not stick
  return cache.get(k);
};
const chatFull = memo(fullMemo, attUrl), chatThumb = memo(thumbMemo, thumbUrl);

function openChatMedia(m) {
  const all = S.msgs.filter(x => (x.kind === 'image' || x.kind === 'video') && x.attachment?.path && !x.view_once && !x.deleted_all);
  let at = all.findIndex(x => x.id === m.id);
  if (at < 0) { all.push(m); at = all.length - 1; }
  // Bound the work for a chat with hundreds of pictures: 30 either side is plenty.
  const lo = Math.max(0, at - 30), items = all.slice(lo, at + 31);
  openMediaViewer({ items, index: at - lo, nameOf, getFull: chatFull, getThumb: chatThumb, minimal: true });
}

/* ── voice notes ───────────────────────────────────────────────────────── */
// Slim one-row player: play/pause, a waveform you can tap or drag to jump to any
// point (even before playing), elapsed time and a tap-to-cycle speed chip.
const VN_RATES = [1, 1.5, 2];
let vnRate = 1;
const VN_PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M9 6.2v11.6L18.2 12z"/></svg>';
const VN_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.4"/><rect x="13.5" y="5" width="4" height="14" rx="1.4"/></svg>';
const fmtRate = r => `${r}×`;

function voicePlayer(m, bub) {
  const a = m.attachment || {};
  const id = String(m.id);
  const BAR = 2, GAP = 3, H = 20;
  const cv = h('canvas', { class: 'vn-wave', role: 'slider', 'aria-label': 'Voice message position' });
  const btn = h('button', { class: 'vn-play', type: 'button', 'aria-label': 'Play voice message' });
  btn.innerHTML = `${RING}<span class="vn-ico">${VN_PLAY}</span>`;
  const ico = btn.querySelector('.vn-ico');
  const time = h('span', { class: 'vn-time' }, '0:00');
  const tot = h('span', { class: 'vn-time vn-total' }, dur(a.duration || 0));
  const spd = h('button', { class: 'vn-speed', type: 'button', 'aria-label': 'Playback speed' }, fmtRate(vnRate));
  const row = h('div', { class: 'voice' }, btn, h('div', { class: 'vn-body' }, cv, h('div', { class: 'vn-times' }, time, tot)), spd);
  bub.append(row);

  // Normalise so a quiet recording still reads as a waveform, not a flat line.
  const raw = a.waveform || [];
  const top = raw.reduce((x, y) => Math.max(x, y || 0), 0) || 1;
  const peaks = raw.map(v => Math.min(1, (v || 0) / top));
  let progress = 0, size = '';
  const total = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : a.duration || 0);
  const draw = (p = progress) => {
    progress = Math.min(1, Math.max(0, p || 0));
    setRing(btn, progress);
    const dpr = devicePixelRatio || 1;
    const cssW = cv.clientWidth || 160;
    const key = cssW + 'x' + dpr;
    if (key !== size) { size = key; cv.width = Math.round(cssW * dpr); cv.height = Math.round(H * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const color = getComputedStyle(cv).color;
    const n = Math.max(12, Math.floor((cssW + GAP) / (BAR + GAP)));
    const step = cssW / n;
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      let v;
      if (peaks.length) {
        const lo = Math.floor(i / n * peaks.length), hi = Math.max(lo + 1, Math.floor((i + 1) / n * peaks.length));
        let sum = 0; for (let k = lo; k < hi; k++) sum += peaks[k] || 0;
        v = sum / (hi - lo);
      } else v = 0.35 + 0.25 * Math.sin(i * 0.7) * Math.sin(i * 0.23 + 1);
      const bh = Math.max(3, (0.14 + 0.86 * Math.pow(Math.min(1, v), 0.8)) * H);
      const x = i * step + (step - BAR) / 2, y = (H - bh) / 2;
      ctx.globalAlpha = (i + 0.5) / n <= progress ? 1 : 0.36;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, BAR, bh, BAR / 2); else ctx.rect(x, y, BAR, bh);
      ctx.fill();
    }
    // playhead line, so it is obvious where you are and where you are dragging
    if (isCurrent(id) || dragging) {
      ctx.globalAlpha = 1;
      const px = Math.min(cssW - 1, Math.max(1, progress * cssW));
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px - 1, 0, 2, H, 1); else ctx.rect(px - 1, 0, 2, H);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    cv.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
  };
  let dragging = false;
  requestAnimationFrame(() => draw());
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw()).observe(cv);

  // timeupdate only fires ~4×/s; a frame loop keeps the progress smooth while playing.
  let raf = 0;
  const frame = () => {
    raf = 0;
    if (!isCurrent(id) || audio.paused) return;
    if (!dragging) {
      draw((audio.currentTime || 0) / (total() || 1));
      time.textContent = dur(audio.currentTime || 0);
    }
    raf = requestAnimationFrame(frame);
  };

  let mine = false;
  watch(row, () => {
    const on = isCurrent(id);
    const playing = on && !audio.paused;
    ico.innerHTML = playing ? VN_PAUSE : VN_PLAY;
    btn.setAttribute('aria-label', playing ? 'Pause voice message' : 'Play voice message');
    row.classList.toggle('is-playing', playing);
    row.classList.toggle('is-active', on);
    spd.textContent = fmtRate(vnRate);
    if (on) {
      mine = true;
      if (total()) tot.textContent = dur(total());
      if (audio.playbackRate !== vnRate) audio.playbackRate = vnRate;
      if (!dragging) {
        draw((audio.currentTime || 0) / (total() || 1));
        time.textContent = dur(audio.currentTime || 0);
      }
      if (playing && !raf) raf = requestAnimationFrame(frame);
    } else if (mine) { mine = false; draw(0); time.textContent = '0:00'; }
  });

  const play = () => playTrack(id, `Voice message · ${S.chat?.name || ''}`, () => attUrl(a))
    .then(() => { audio.defaultPlaybackRate = vnRate; audio.playbackRate = vnRate; }).catch(oops);
  btn.onclick = e => {
    e.stopPropagation();
    if (isCurrent(id) && !audio.paused) audio.pause(); else play();
  };
  spd.onclick = e => {
    e.stopPropagation();
    vnRate = VN_RATES[(VN_RATES.indexOf(vnRate) + 1) % VN_RATES.length];
    audio.defaultPlaybackRate = vnRate; if (isCurrent(id)) audio.playbackRate = vnRate;
    audio.dispatchEvent(new Event('ratechange')); // nudges every voice bubble to refresh its chip
  };
  audio.addEventListener('ratechange', () => { spd.textContent = fmtRate(vnRate); });

  // Tap or drag anywhere on the waveform to jump there. An idle note starts playing from that point.
  const fracAt = e => {
    const r = cv.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)));
  };
  const jump = f => {
    const t = f * total();
    draw(f); time.textContent = dur(t);
    if (isCurrent(id) && Number.isFinite(audio.duration)) audio.currentTime = t;
  };
  cv.addEventListener('pointerdown', e => {
    e.stopPropagation();
    dragging = true; cv.setPointerCapture(e.pointerId);
    const f = fracAt(e);
    if (isCurrent(id)) jump(f);
    else { draw(f); time.textContent = dur(f * total()); }
  });
  cv.addEventListener('pointermove', e => { if (dragging) jump(fracAt(e)); });
  const end = e => {
    if (!dragging) return;
    dragging = false;
    const f = e.type === 'pointercancel' ? progress : fracAt(e);
    if (isCurrent(id)) { jump(f); if (!audio.paused && !raf) raf = requestAnimationFrame(frame); return; }
    play().then(() => {
      const t = f * total();
      if (t > 0) audio.currentTime = t;
    });
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);

  if (m.meta?.transcript) bub.append(h('div', { class: 'hint', style: { marginTop: '4px' } }, '“' + m.meta.transcript + '”'));
}

/* ── polls ─────────────────────────────────────────────────────────────── */
async function pollView(m, bub) {
  const box = h('div', { class: 'poll' }, h('b', {}, m.meta?.question || 'Poll'));
  bub.append(box);
  const { data: poll } = await sb.from('polls').select('*, poll_options(*)').eq('message_id', m.id).maybeSingle();
  if (!poll) return;
  const { data: votes } = await sb.from('poll_votes').select('*').eq('poll_id', poll.id);
  const total = votes?.length || 0;
  poll.poll_options.sort((a, b) => a.position - b.position).forEach(o => {
    const mine = votes.some(v => v.option_id === o.id && v.user_id === S.me.id);
    const n = votes.filter(v => v.option_id === o.id).length;
    box.append(h('div', {
      class: 'poll-opt', onclick: async e => {
        e.stopPropagation();
        try {
          if (mine) await del('poll_votes', { option_id: o.id, user_id: S.me.id });
          else {
            if (!poll.multi) for (const v of votes.filter(v => v.user_id === S.me.id)) await del('poll_votes', { option_id: v.option_id, user_id: S.me.id });
            await ins('poll_votes', { option_id: o.id, poll_id: poll.id, user_id: S.me.id });
          }
          renderThread(false);
        } catch (err) { oops(err); }
      },
    }, h('div', { class: 'kv' }, h('span', { style: { color: 'inherit', fontWeight: mine ? '600' : '400' } }, (mine ? '● ' : '○ ') + o.label), h('small', {}, String(n))),
      h('div', { class: 'poll-bar' }, h('i', { style: { width: total ? (n / total * 100) + '%' : '0%' } }))));
  });
  box.append(h('small', { class: 'hint' }, `${total} vote${total === 1 ? '' : 's'}`));
}

/* ── link previews (cached in DB, filled by an Edge Function) ──────────── */
const previewSeen = new Set();
// url can be user-typed text a naive regex flagged as a "link" (bad port,
// stray punctuation, missing scheme, etc.) — new URL() throws TypeError on
// any of that, and since linkPreview() is fired without await (see call
// site below), an uncaught throw here becomes a silent unhandled promise
// rejection instead of ever showing up as a message the user can act on.
const safeHost = url => { try { return new URL(url).hostname; } catch { return url; } };
async function fetchPreview(url, card) {
  try {
    let { data } = await sb.from('link_previews').select('*').eq('url', url).maybeSingle();
    if (!data && !previewSeen.has(url)) {
      previewSeen.add(url);
      const { data: fn } = await sb.functions.invoke('link-preview', { body: { url } });
      data = fn?.preview || null;
    }
    if (!data) return;
    clear(card).append(
      data.image && h('img', { src: data.image, loading: 'lazy', style: { borderRadius: '8px', maxHeight: '150px', objectFit: 'cover' } }),
      h('b', {}, data.title || url),
      data.description && h('small', {}, data.description.slice(0, 160)),
      h('small', { class: 'hint' }, data.site || safeHost(url)));
  } catch { /* preview is a nicety, never block the message */ }
}
async function linkPreview(url, bub) {
  // A link preview is pure cost for a message that already delivered its
  // actual content (the text): it fetches a remote page's metadata plus,
  // often, a thumbnail image the person never asked to download. On a
  // slow/metered connection that is exactly the kind of weight this app is
  // meant to avoid carrying, so it becomes tap-to-load there — the hostname
  // still shows for free, nothing crosses the network until it's wanted.
  if (isSlowNetwork()) {
    const card = h('div', { class: 'preview-card', style: { cursor: 'pointer' } },
      h('small', {}, '🔗 ' + safeHost(url) + ' · tap to load preview'));
    card.onclick = e => { e.stopPropagation(); fetchPreview(url, card); };
    bub.append(card);
    return;
  }
  const card = h('div', { class: 'preview-card' }, h('small', {}, safeHost(url)));
  bub.append(card);
  fetchPreview(url, card);
}

/* ── per-message actions ───────────────────────────────────────────────────
   Tapping a message lifts a copy of it above a soft scrim, with a reaction bar
   on one side and the actions on the other. The copy glides to wherever there
   is room for both, so nothing is ever covered by the thing you tapped. */
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
let mm = null;

function closeMsgMenu(instant = false) {
  const cur = mm; if (!cur) return;
  mm = null;
  removeEventListener('keydown', cur.onKey, true);
  removeEventListener('resize', cur.onResize);
  cur.layer.classList.remove('is-open');
  cur.layer.classList.add('is-closing');
  const done = () => { cur.layer.remove(); cur.source.classList.remove('mm-source'); };
  if (instant) done(); else setTimeout(done, 220);
}

function openMsgMenu(m, out, source, point) {
  closeMsgMenu(true);
  const host = $('#app') || document.body;
  const r = source.getBoundingClientRect();
  const canEdit = out && !m.attachment && !m.cipher && Date.now() - new Date(m.created_at) < 15 * 60000;
  // Admin powers exist only in groups. A DM's starter is stored as 'owner', but that gives
  // no right over the other person's messages.
  const isAdmin = S.chat?.type !== 'dm' && S.members.find(x => x.user_id === S.me.id)?.role !== 'member';
  const starred = S.starred.has(m.id);
  const act = fn => async () => { closeMsgMenu(); try { await fn(); } catch (e) { oops(e); } };

  /* reaction bar */
  const mine = new Set((S.reacts.get(m.id) || []).filter(x => x.user_id === S.me.id).map(x => x.emoji));
  const bar = h('div', { class: 'mm-react', role: 'toolbar', 'aria-label': 'React' },
    QUICK_REACTIONS.map((e, i) => h('button', {
      class: 'mm-emoji' + (mine.has(e) ? ' is-mine' : ''), type: 'button', 'aria-label': `React ${e}`,
      style: { '--i': i }, onclick: act(() => react(m.id, e)),
    }, e)),
    h('button', { class: 'mm-emoji mm-more', type: 'button', 'aria-label': 'More reactions', style: { '--i': QUICK_REACTIONS.length }, onclick: act(() => reactPicker(m.id)) }, iconEl('plus', 18)));

  /* quick tiles + list */
  const tile = (icon, label, fn, on) => h('button', { class: 'mm-tile' + (on ? ' is-on' : ''), type: 'button', onclick: act(fn) }, iconEl(icon, 20), h('span', {}, label));
  const row = (icon, label, fn, cls = '') => h('button', { class: 'mm-row ' + cls, type: 'button', role: 'menuitem', onclick: act(fn) }, iconEl(icon, 17), h('span', {}, label));

  const tiles = h('div', { class: 'mm-tiles' },
    tile('m-reply', 'Reply', () => setReply(m)),
    tile('m-forward', 'Forward', () => forwardPicker([m.id])),
    m.body ? tile('m-copy', 'Copy', () => navigator.clipboard.writeText(m.body).then(() => toast('Copied'))) : tile('m-select', 'Select', () => toggleSelect(m.id)),
    tile('m-star', starred ? 'Unstar' : 'Star', () => toggleStar(m.id), starred));

  const list = h('div', { class: 'mm-list', role: 'menu' },
    canEdit && row('edit', 'Edit', async () => {
      const v = await promptBox('Edit message', { label: 'Text', value: m.body || '' });
      if (v !== null) await rpc('edit_message', { p_message: m.id, p_body: v });
    }),
    row('m-pushpin', m.pinned_at ? 'Unpin' : 'Pin', () => togglePin(m)),
    row('m-bookmark', S.bookmarked.has(m.id) ? 'Remove from read later' : 'Read later', () => toggleBookmark(m)),
    m.body && row('m-select', 'Select', () => toggleSelect(m.id)),
    m.body && 'Translator' in self && row('globe', 'Translate', () => translate(m)),
    row('m-info', 'Message info', () => infoBox(m)),
    h('div', { class: 'mm-sep' }),
    row('m-trash', 'Delete for me', async () => {
      await ins('message_hides', { message_id: m.id, user_id: S.me.id });
      m.hiddenLocal = true; renderThread(false);
    }, 'danger'),
    ((out && Date.now() - new Date(m.created_at) < 3600e3) || isAdmin) && row('m-trash', 'Delete for everyone', async () => { await rpc('delete_for_everyone', { p_message: m.id }); }, 'danger'),
    !out && row('shield', 'Report message', async () => {
      const reason = await promptBox('Report', { label: 'What is wrong with it?' });
      if (reason) { await ins('reports', { reporter_id: S.me.id, message_id: m.id, user_id: m.sender_id, reason }); toast('Reported.'); }
    }, 'danger'));

  const cancel = h('button', { class: 'mm-cancel', type: 'button', onclick: () => closeMsgMenu() }, 'Cancel');
  const card = h('div', { class: 'mm-card' }, tiles, list, cancel);

  /* the lifted copy of the message */
  const ghost = source.cloneNode(true);
  ghost.classList.remove('sel', 'arrive', 'swiping', 'swipe-back');
  ghost.classList.add('mm-ghost');
  ghost.removeAttribute('tabindex'); ghost.removeAttribute('data-mid');
  ghost.querySelectorAll('video').forEach(v => v.removeAttribute('controls'));
  const ghostBox = h('div', { class: 'mm-ghostbox' }, ghost);

  const scrim = h('div', { class: 'mm-scrim' });
  scrim.addEventListener('pointerdown', () => closeMsgMenu());
  const layer = h('div', { class: 'mm-layer ' + (out ? 'is-out' : 'is-in') }, scrim, bar, ghostBox, card);
  host.append(layer);

  /* layout: measure, then find a spot where bar + message + card all fit */
  const vh = (window.visualViewport?.height || innerHeight), vw = innerWidth;
  const padT = 14 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0), padB = 14, gap = 8;
  const barH = bar.offsetHeight, barW = bar.offsetWidth;
  const cardW = Math.min(252, vw - 24);
  card.style.width = cardW + 'px';
  const room = vh - padT - padB - barH - gap * 2;
  const cardH = Math.min(card.scrollHeight, Math.max(160, room - Math.min(r.height, 96)));
  card.style.maxHeight = cardH + 'px';
  const ghostH = Math.min(r.height, Math.max(56, room - cardH));
  ghostBox.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${ghostH}px`;
  const total = barH + gap + ghostH + gap + cardH;
  let top = Math.min(Math.max(r.top - barH - gap, padT), vh - padB - total);
  top = Math.max(padT, top);
  const ghostTop = top + barH + gap;
  const edge = (w) => out ? Math.min(vw - 12, r.right) - w : Math.max(12, r.left);
  const barLeft = Math.max(12, Math.min(edge(barW), vw - 12 - barW));
  const cardLeft = Math.max(12, Math.min(edge(cardW), vw - 12 - cardW));
  bar.style.cssText = `left:${barLeft}px;top:${top}px;transform-origin:${out ? 'right' : 'left'} bottom`;
  card.style.cssText += `;left:${cardLeft}px;top:${ghostTop + ghostH + gap}px;transform-origin:${out ? 'right' : 'left'} top`;
  ghostBox.style.setProperty('--dy', (ghostTop - r.top) + 'px');

  source.classList.add('mm-source');
  requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('is-open')));

  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeMsgMenu(); source.focus?.({ preventScroll: true }); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...layer.querySelectorAll('.mm-tile, .mm-row, .mm-cancel')];
      const i = items.indexOf(document.activeElement);
      const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
      if (next) { e.preventDefault(); next.focus(); }
    }
  };
  const onResize = () => closeMsgMenu(true);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);
  mm = { layer, source, onKey, onResize };
  if (!point?.x) layer.querySelector('.mm-tile')?.focus({ preventScroll: true });
}

function infoBox(m) {
  const rows = S.status.get(m.id) || [];
  modal(h('h3', { class: 'display' }, 'Message info'),
    h('div', { class: 'stack' },
      h('div', { class: 'kv' }, h('span', {}, 'Sent'), h('b', {}, new Date(m.created_at).toLocaleString())),
      ...rows.map(r => h('div', { class: 'kv' }, h('span', {}, nameOf(r.user_id)),
        h('b', {}, r.read_at ? 'read ' + clock(r.read_at) : r.delivered_at ? 'delivered ' + clock(r.delivered_at) : 'sent'))),
      !rows.length && h('p', { class: 'hint' }, 'No recipients recorded.')),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
}

async function translate(m) {
  // Uses the browser's built-in Translator API when available. No third-party
  // service is called, and nothing is silently faked when it is missing.
  if (!('Translator' in self)) return toast('This browser has no on-device translator. Nothing else is wired up, so no translation.', true);
  try {
    const target = navigator.language.split('-')[0];
    const tr = await self.Translator.create({ sourceLanguage: 'auto', targetLanguage: target });
    const out = await tr.translate(m.body);
    modal(h('h3', { class: 'display' }, 'Translation'), h('p', {}, out),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
  } catch (e) { oops(e); }
}

const EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉', '👀', '💯'];
function reactPicker(id) {
  const mine = new Set((S.reacts.get(id) || []).filter(x => x.user_id === S.me.id).map(x => x.emoji));
  modal(h('h3', { class: 'display' }, 'React'),
    h('div', { class: 'emoji-grid' },
      EMOJI.map((e, i) => h('button', {
        class: 'emoji-pick' + (mine.has(e) ? ' is-mine' : ''), type: 'button', style: { '--i': i },
        onclick: () => { closeModal(); react(id, e); },
      }, e))));
}
export async function react(messageId, emoji) {
  const mine = (S.reacts.get(messageId) || []).some(r => r.user_id === S.me.id && r.emoji === emoji);
  try {
    if (mine) await del('reactions', { message_id: messageId, user_id: S.me.id, emoji });
    else await ins('reactions', { message_id: messageId, user_id: S.me.id, emoji });
  } catch (e) { oops(e); }
}
export async function toggleStar(id) {
  try {
    if (S.starred.has(id)) { await del('stars', { message_id: id, user_id: S.me.id }); S.starred.delete(id); }
    else { await ins('stars', { message_id: id, user_id: S.me.id }); S.starred.add(id); }
    renderThread(false);
  } catch (e) { oops(e); }
}
export async function toggleBookmark(m) {
  try {
    if (S.bookmarked.has(m.id)) { await del('bookmarks', { message_id: m.id, user_id: S.me.id }); S.bookmarked.delete(m.id); }
    else {
      const note = await promptBox('Read later', { label: 'Note (optional)' });
      await ins('bookmarks', { message_id: m.id, user_id: S.me.id, note: note || null });
      S.bookmarked.add(m.id);
    }
    renderThread(false);
  } catch (e) { oops(e); }
}
export async function togglePin(m) {
  try {
    const nowPinned = await rpc('toggle_pin', { p_message: m.id });
    m.pinned_at = nowPinned ? new Date().toISOString() : null;
    renderPinStrip(); renderThread(false);
  } catch (e) { oops(e); }
}

/* What a pinned message looks like in one line. A pinned photo has no body, a
   deleted message has had its body wiped, and an encrypted one may not have
   been opened yet, so "[text]" (the old fallback, which printed the raw kind in
   brackets) is never the right answer. */
const KIND_LABEL = {
  image: 'Photo', video: 'Video', voice: 'Voice message', audio: 'Audio', document: 'Document',
  sticker: 'Sticker', location: 'Location', contact: 'Contact', poll: 'Poll', call: 'Call',
};
export function previewOf(m) {
  const body = String(m.body || '').replace(/\s+/g, ' ').trim();
  if (body) return body;
  if (m.kind === 'document' && m.attachment?.name) return m.attachment.name;
  if (KIND_LABEL[m.kind]) return KIND_LABEL[m.kind];
  return m.cipher ? 'Encrypted message' : 'Message';
}

let pinIdx = -1, pinChat = null, pinCount = 0;
export function renderPinStrip() {
  const strip = $('#pin-strip');
  // Deleted messages keep their pinned_at but have no content left to show;
  // counting them is how the strip ended up announcing a pin that read "[text]".
  const pins = S.msgs.filter(m => m.pinned_at && !m.deleted_all)
    .sort((a, b) => new Date(a.pinned_at) - new Date(b.pinned_at));
  if (!pins.length) { strip.hidden = true; clear(strip); strip.onclick = null; pinIdx = -1; return; }
  const cid = S.chat?.chat_id ?? null;
  // open on the newest pin, and snap back to it whenever the chat or the number of pins changes
  if (pinChat !== cid || pinCount !== pins.length || pinIdx < 0 || pinIdx >= pins.length) { pinChat = cid; pinCount = pins.length; pinIdx = pins.length - 1; }
  const cur = pins[pinIdx];
  const many = pins.length > 1;
  strip.hidden = false;
  strip.setAttribute('role', 'button');
  strip.tabIndex = 0;
  strip.setAttribute('aria-label', many ? `Pinned message ${pinIdx + 1} of ${pins.length}. Tap to jump to it.` : 'Pinned message. Tap to jump to it.');
  const bars = many ? h('span', { class: 'pin-bars', 'aria-hidden': 'true' },
    pins.map((_, i) => h('i', { class: i === pinIdx ? 'on' : '' }))) : null;
  // Node.append() turns a null argument into the text "null", so optional
  // children are filtered out here rather than passed through (h() does this
  // for its own children, but append() on the strip does not).
  clear(strip).append(...[
    h('span', { class: 'pin-chip', 'aria-hidden': 'true' }, iconEl('pin', 16)),
    bars,
    h('span', { class: 'pin-text' },
      h('b', { class: 'pin-title' }, many ? `Pinned message ${pinIdx + 1} of ${pins.length}` : 'Pinned message'),
      h('span', { class: 'pin-preview' }, `${cur.sender_id === S.me?.id ? 'You' : nameOf(cur.sender_id)}: ${previewOf(cur)}`)),
    many ? h('button', {
      class: 'pin-list', type: 'button', title: 'All pinned messages', 'aria-label': 'All pinned messages',
      onclick: e => { e.stopPropagation(); openPinList(pins); },
    }, iconEl('list', 18)) : null,
  ].filter(Boolean));
  const go = () => {
    jumpTo(cur.id);
    if (many) { pinIdx = (pinIdx - 1 + pins.length) % pins.length; renderPinStrip(); }
  };
  strip.onclick = go;
  strip.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
}

function openPinList(pins) {
  const icons = { image: 'image', video: 'video', voice: 'mic', audio: 'mic', call: 'call' };
  const row = p => {
    const face = h('span', { class: 'pl-face', 'aria-hidden': 'true' }, iconEl(icons[p.kind] || 'pin', 18));
    if ((p.kind === 'image' || p.kind === 'video') && p.attachment) {
      thumbUrl(p.attachment).then(src => {
        if (!src) return;
        const img = h('img', { alt: '' });
        img.onload = () => face.replaceChildren(img);   // keep the icon if it can't be shown
        img.src = src;
      }).catch(() => {});
    }
    const at = new Date(p.created_at);
    return h('button', { class: 'pl-row', type: 'button', onclick: () => { closeModal(); jumpTo(p.id); } },
      face,
      h('span', { class: 'pl-txt' },
        h('span', { class: 'pl-top' }, h('b', {}, p.sender_id === S.me?.id ? 'You' : nameOf(p.sender_id)),
          h('small', {}, at.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))),
        h('span', { class: 'pl-prev' }, previewOf(p).slice(0, 140))));
  };
  modal(h('h3', { class: 'display' }, `${pins.length} pinned`),
    h('div', { class: 'pl-list' }, [...pins].reverse().map(row)));
}

export function setReply(m) {
  S.replyTo = m;
  const chip = $('#reply-chip');
  chip.hidden = false;
  clear(chip).append(h('b', {}, nameOf(m.sender_id)),
    h('span', { class: 'muted' }, (m.body || `[${m.kind}]`).slice(0, 90)),
    h('button', { class: 'btn small ghost', onclick: () => { S.replyTo = null; chip.hidden = true; } }, '✕'));
  $('#input').focus();
}

export function jumpTo(id) {
  const el = document.querySelector(`[data-mid="${id}"]`);
  if (!el) return toast('Scroll back a bit, it is not loaded yet.');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('sel');
  setTimeout(() => el.classList.remove('sel'), 1200);
}

/* ── multi-select ──────────────────────────────────────────────────────── */
export function toggleSelect(id) {
  S.selection.has(id) ? S.selection.delete(id) : S.selection.add(id);
  const bar = $('#select-bar');
  bar.hidden = S.selection.size === 0;
  S.selection.size ? pushLayer('select', clearSelection) : popLayer('select');
  $('#select-count').textContent = `${S.selection.size} selected`;
  renderThread(false);
}
export function clearSelection() { popLayer('select'); S.selection.clear(); $('#select-bar').hidden = true; renderThread(false); }

export function forwardPicker(messageIds) {
  const picked = new Map();            // chat_id -> { name, photo, box }, in the order they were chosen
  const n = messageIds.length;
  const photoOf = c => c.icon_url || (c.type === 'dm' ? person(c.other_id)?.photo_url : null) || null;
  const face = (name, photo, cls) => h('span', { class: cls }, photo ? h('img', { src: photo, alt: '' }) : initials(name));
  const chats = S.chats.filter(c => !c.archived);

  const send = h('button', { class: 'fw-send', type: 'button' }, 'Send');
  send.disabled = true;
  const tray = h('div', { class: 'fw-tray', 'aria-label': 'Selected chats' });
  tray.hidden = true;

  // One place that redraws everything that depends on the selection.
  const paint = () => {
    const count = picked.size;
    send.disabled = count === 0;
    send.textContent = count ? `Send to ${count} chat${count > 1 ? 's' : ''}` : 'Send';
    clear(tray);
    tray.hidden = count === 0;
    picked.forEach((it, id) => tray.append(h('button', {
      class: 'fw-chip', type: 'button', 'aria-label': `Remove ${it.name}`,
      onclick: () => { it.box.checked = false; picked.delete(id); paint(); },
    }, face(it.name, it.photo, 'fw-chip-av'), h('span', { class: 'fw-chip-name' }, it.name), iconEl('x', 12))));
    if (count) tray.scrollLeft = tray.scrollWidth;
  };

  const rows = chats.map(c => {
    const name = c.name || 'Chat';
    const photo = photoOf(c);
    const box = h('input', { class: 'fw-in', type: 'checkbox', 'aria-label': name });
    box.addEventListener('change', () => {
      box.checked ? picked.set(c.chat_id, { name, photo, box }) : picked.delete(c.chat_id);
      paint();
    });
    const row = h('label', { class: 'fw-row' },
      box, face(name, photo, 'fw-av'),
      h('span', { class: 'fw-name' }, name),
      h('span', { class: 'fw-check', 'aria-hidden': 'true' }, iconEl('check', 13)));
    row.dataset.name = name.toLowerCase();
    return row;
  });

  const empty = h('div', { class: 'fw-empty' }, chats.length ? 'No chats match your search.' : 'You have no chats to forward to yet.');
  empty.hidden = chats.length > 0;
  const list = h('div', { class: 'fw-list', role: 'group', 'aria-label': 'Chats' }, rows, empty);

  const input = h('input', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats', autocomplete: 'off', enterkeyhint: 'search' });
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    rows.forEach(r => { const hit = !q || r.dataset.name.includes(q); r.hidden = !hit; if (hit) shown++; });
    empty.hidden = shown > 0 || !chats.length;
  });

  let sending = false;
  send.onclick = async () => {
    if (sending || !picked.size) return;
    sending = true; send.disabled = true; send.textContent = 'Sending\u2026';
    try {
      const count = await rpc('forward_messages', { p_messages: messageIds, p_chats: [...picked.keys()] });
      closeModal(); clearSelection(); toast(`Forwarded ${count}.`);
    } catch (e) { sending = false; paint(); oops(e); }
  };

  modal(h('div', { class: 'fw' },
    h('div', { class: 'fw-head' },
      h('h3', { class: 'display' }, 'Forward'),
      h('p', { class: 'fw-sub' }, `${n} message${n > 1 ? 's' : ''}`)),
    tray,
    chats.length > 1 && h('label', { class: 'fw-search' }, iconEl('search', 17), input),
    list,
    h('p', { class: 'fw-note' }, 'Encrypted messages are skipped: their key is not shared with the target chat.'),
    h('div', { class: 'fw-foot' },
      h('button', { class: 'fw-cancel', type: 'button', onclick: closeModal }, 'Cancel'),
      send)));
}

export function mountThread() {
  const thread = $('#thread');
  thread.addEventListener('scroll', () => {
    atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    if (atBottom && unseenBelow) { unseenBelow = 0; paintJumpPill(); }
    // fetch early, so older messages are there before the finger reaches the top
    if (thread.scrollTop < 600) loadOlder().catch(oops);
  }, { passive: true });
  $('#jump-new').onclick = () => {
    const still = document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    thread.scrollTo({ top: thread.scrollHeight, behavior: still ? 'auto' : 'smooth' });
    unseenBelow = 0; paintJumpPill();
  };
  $('#sel-forward').onclick = () => forwardPicker([...S.selection]);
  $('#sel-star').onclick = async () => { for (const id of S.selection) if (!S.starred.has(id)) await toggleStar(id); clearSelection(); };
  $('#sel-cancel').onclick = clearSelection;
  $('#sel-delete').onclick = async () => {
    if (!await confirmBox(`Delete ${S.selection.size} message(s)?`, 'Deletes for you. Your own recent ones go for everyone.', 'Delete')) return;
    for (const id of S.selection) {
      const m = S.msgs.find(x => x.id === id);
      const recentMine = m.sender_id === S.me.id && Date.now() - new Date(m.created_at) < 3600e3;
      try {
        if (recentMine) await rpc('delete_for_everyone', { p_message: id });
        else { await ins('message_hides', { message_id: id, user_id: S.me.id }); m.hiddenLocal = true; }
      } catch (e) { oops(e); }
    }
    clearSelection();
  };
}
