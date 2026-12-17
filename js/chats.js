import { pushLayer, popLayer } from './nav.js';
import { sb, rpc, sel, upd, del, ins, channel, drop } from './db.js';
import { S, person, emit } from './state.js';
import { $, h, clear, toast, oops, modal, closeModal, confirmBox, promptBox, popMenu, longPress, shortWhen, initials, lastSeenText, debounce, setActiveNav, avatarData, clearToasts, iconEl } from './util.js';
import { applyChatStyle, applyWallpaper, applySettings, rememberChatStyle } from './theme.js';
import { renderThread, appendMessage, patchStatus, patchReaction, loadMessages, applyCachedThread, resetJumpPill } from './thread.js';
import { renderAttachRow } from './composer.js';
import { newChatView } from './new-chat.js';
import { notify } from './notify.js';
import { getMemThread, warmCache } from './cache.js';
import { isNetworkError } from './net.js';
import { mergeIntoThread } from './outbox.js';
import './popmenu-skin.js';
import { rememberUnread, refreshHighlightsBanner, hideHighlightsBanner } from './highlights.js';

export async function loadPeople(ids) {
  const need = [...new Set(ids.filter(Boolean))].filter(id => !S.people.has(id));
  if (!need.length) return;
  const rows = await rpc('people_info', { p_ids: need });
  rows.forEach(r => S.people.set(r.id, r));
}

export async function loadFolders() {
  S.folders = await sel('folders', { eq: { user_id: S.me.id }, order: ['position'] });
  renderFolders();
}

function renderFolders() {
  const wrap = clear($('#folders'));
  if (S.view !== 'chats') return;
  const chip = (label, key, count) => h('button', {
    class: 'chip' + (S.folder === key ? ' is-on' : ''),
    onclick: () => { S.folder = key; renderFolders(); renderChatList(); },
  }, count ? `${label} ${count}` : label);
  wrap.append(chip('All', null));
  const unread = S.chats.filter(c => c.unread > 0 && !c.archived).length;
  wrap.append(chip('Unread', 'unread', unread || ''));
  S.folders.forEach(f => {
    const c = wrap.appendChild(chip(f.name, f.id));
    c.oncontextmenu = async e => {
      e.preventDefault();
      if (await confirmBox(`Delete "${f.name}"?`, 'Chats inside it stay put, they just lose the tab.', 'Delete')) {
        await del('folders', { id: f.id });
        if (S.folder === f.id) S.folder = null;
        loadFolders();
      }
    };
  });
  wrap.append(chip('Archived', 'archived'));
  wrap.append(h('button', {
    class: 'chip add', onclick: async () => {
      const name = await promptBox('New tab', { label: 'Name', note: 'Drop chats into it from a chat\u2019s menu.' });
      if (!name) return;
      await ins('folders', { user_id: S.me.id, name, position: S.folders.length });
      loadFolders();
    },
  }, '+ Tab'));
}

function paintListSkeleton() {
  const body = clear($('#list-body'));
  for (let i = 0; i < 6; i++) {
    body.append(h('div', { class: 'row-skel' },
      h('div', { class: 'av' }),
      h('div', { class: 'row-main' }, h('div', { class: 'skel-bar w1' }), h('div', { class: 'skel-bar w2' }))));
  }
}

export async function loadChats() {
  if (!S.chats.length) paintListSkeleton();
  S.chats = await rpc('chat_overview');
  await loadPeople(S.chats.map(c => c.other_id));
  renderChatList();
  updateBadge();
  // Pull every chat's last-known thread up from disk into the synchronous
  // memory cache now, in the background — so by the time a chat actually
  // gets tapped, openChat() can paint it with no I/O wait at all.
  warmCache(S.chats.map(c => c.chat_id));
}

function matchesFolder(c) {
  if (S.folder === 'archived') return c.archived;
  if (c.archived) return false;
  if (S.folder === 'unread') return c.unread > 0;
  if (S.folder) return c.folder_id === S.folder;
  return true;
}

/* What the second line of a chat row says, the way WhatsApp does it: the real
   last message, "You: " in front of one you sent, the sender's first name in
   front of someone else's in a group, and a proper line for a deleted message.
   It used to fall through to "No messages yet" whenever the last message had no
   text body, which is every deleted message and every message whose body is
   hidden, so a busy chat read as empty. "No messages yet" now means exactly
   that: last_kind is null only when the chat has no messages at all. */
const KIND_WORD = { image: 'Photo', video: 'Video', voice: 'Voice note', audio: 'Audio',
  document: 'Document', location: 'Location', contact: 'Contact', poll: 'Poll', call: 'Call', sticker: 'Sticker' };
const previewText = c => {
  if (c.locked) return 'Locked chat';
  if (!c.last_kind) return 'No messages yet';
  const mine = !!c.last_sender && c.last_sender === S.me?.id;
  if (c.last_deleted) return mine ? 'You deleted this message' : 'This message was deleted';
  let text = c.last_body || KIND_WORD[c.last_kind];
  // No text and not a media kind: either an encrypted body this list cannot
  // read, or (on a database that has not got last_deleted yet) a deleted one.
  if (!text) return c.e2ee ? 'Encrypted message' : (mine ? 'You deleted this message' : 'This message was deleted');
  if (c.last_kind === 'system') return text;
  if (mine) return 'You: ' + text;
  if (c.type !== 'dm' && c.last_sender) {
    const first = person(c.last_sender)?.display_name?.split(' ')[0];
    if (first) return first + ': ' + text;
  }
  return text;
};

export const chatPhoto = c => c.icon_url || (c.type === 'dm' ? person(c.other_id)?.photo_url : null) || null;

/* Solid status glyphs, sat under the time the way iPhone messengers do it. */
const PIN = '<path d="M14.600 2.600l6.800 6.800c.600.600.200 1.600-.700 1.600l-1.500.100-3.600 3.600c.500 2 0 3.900-1.200 5.100-.400.400-1 .400-1.400 0L9 15.800l-4.800 4.800c-.500.500-1.300-.300-.8-.8L8.200 15 4.200 11c-.400-.400-.400-1 0-1.400 1.200-1.200 3.100-1.700 5.100-1.200l3.600-3.600.100-1.500c0-.900 1-1.300 1.600-.700z"/>';
const MUTE = '<path d="M12 2.500c-3.600 0-6.200 2.800-6.200 6.400v3.600l-1.600 3c-.4.800.1 1.500 1 1.500h13.600c.900 0 1.400-.7 1-1.5l-1.600-3V8.900c0-3.600-2.600-6.400-6.200-6.400zM9.4 18.6a2.700 2.700 0 0 0 5.2 0z"/><path d="M3.500 3l17 18" fill="none" stroke="var(--r-sheet, var(--bg))" stroke-width="4.500"/><path d="M3.500 3l17 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
const mark = (label, shape) => h('span', {
  class: 'row-mark', role: 'img', 'aria-label': label,
  html: `<svg viewBox="0 0 24 24" fill="currentColor">${shape}</svg>`,
});

export function renderChatList() {
  if (S.view !== 'chats') return;
  const body = clear($('#list-body'));
  const rows = S.chats.filter(matchesFolder);
  // The tab chips are hidden on the Chats screen, so archive gets its own row.
  const archived = S.chats.filter(x => x.archived).length;
  const inArchive = S.folder === 'archived';
  if (inArchive || (!S.folder && archived)) {
    body.append(h('button', {
      class: 'arch-row',
      onclick: () => { S.folder = inArchive ? null : 'archived'; renderFolders(); renderChatList(); },
    }, iconEl(inArchive ? 'back' : 'archive', 20), h('b', {}, 'Archived'), !inArchive && h('span', {}, String(archived))));
  }
  if (!rows.length) {
    body.append(h('div', { class: 'empty' }, h('p', {}, 'Nothing here'),
      h('p', { class: 'hint' }, inArchive ? 'No archived chats.' : S.folder ? 'No chats in this tab yet.' : 'Find someone in People to start.')));
    return;
  }
  rows.forEach(c => {
    const p = person(c.other_id);
    const photo = chatPhoto(c);
    const av = photo
      ? h('img', { class: 'av', src: photo, alt: '', decoding: 'sync' })
      : h('div', { class: 'av' }, initials(c.name));
    const row = h('button', {
      class: 'row' + (S.chat?.chat_id === c.chat_id ? ' is-on' : ''),
      'data-id': c.chat_id,
      // A long press that opened the menu must not also open the chat when the
      // finger lifts — longPress() flags the element, this clears the flag.
      onclick: e => {
        if (row.dataset.pressed) { delete row.dataset.pressed; return; }
        openChat(c.chat_id);
      },
      oncontextmenu: e => { e.preventDefault(); chatMenu(c, { x: e.clientX, y: e.clientY }); },
    },
      av,
      h('div', { class: 'row-main' },
        h('div', { class: 'row-top' },
          h('span', { class: 'row-name' }, c.name || 'Chat'),
          c.type !== 'dm' && h('small', { class: 'hint' }, `${c.member_count}`)),
        h('div', { class: 'row-prev' }, previewText(c))),
      h('div', { class: 'row-side' },
        h('span', {}, shortWhen(c.last_at)),
        (c.muted || c.pinned || c.unread > 0) && h('div', { class: 'row-marks' },
          c.muted && mark('Muted', MUTE),
          c.pinned && mark('Pinned', PIN),
          c.unread > 0 && h('b', { class: 'pill' }, String(c.unread)))));
    longPress(row, at => chatMenu(c, at));
    body.append(row);
    if (p?.is_online) row.querySelector('.row-name').append(' ', h('span', { class: 'online-dot', title: 'online' }));
  });
}

/* A real context menu at the finger, not a full-width dialog in the middle of
   the screen. Only the things you'd actually reach for on a long press live
   here; the rest (chat lock, clearing history, moving to a tab) sits in the
   chat's own details panel, where there's room to explain what it does. */
function chatMenu(c, at = {}) {
  const me = { chat_id: c.chat_id, user_id: S.me.id };
  const items = [
    c.type === 'dm'
      ? { label: 'View profile', icon: 'm-person', onclick: async () => (await import('./panels.js')).openProfileCard(c.other_id) }
      : { label: 'Group info', icon: 'm-info', onclick: async () => { await openChat(c.chat_id); (await import('./panels.js')).openChatInfo(); } },
    { label: c.pinned ? 'Unpin' : 'Pin to top', icon: 'm-pushpin', on: c.pinned,
      onclick: async () => { await upd('chat_members', { pinned: !c.pinned }, me); loadChats(); } },
    { label: c.muted ? 'Unmute' : 'Mute', icon: c.muted ? 'm-bell' : 'm-bell-off', on: c.muted,
      onclick: async () => {
        if (c.muted) { await upd('chat_members', { muted_until: null, mute_forever: false }, me); return loadChats(); }
        popMenu([
          { label: 'For 8 hours', icon: 'm-schedule', onclick: async () => { await upd('chat_members', { muted_until: new Date(Date.now() + 8 * 3600e3).toISOString() }, me); loadChats(); } },
          { label: 'For a week', icon: 'm-schedule', onclick: async () => { await upd('chat_members', { muted_until: new Date(Date.now() + 168 * 3600e3).toISOString() }, me); loadChats(); } },
          { label: 'Always', icon: 'm-bell-off', onclick: async () => { await upd('chat_members', { mute_forever: true }, me); loadChats(); } },
        ], { ...at, title: 'Mute ' + (c.name || 'chat') });
      } },
    c.unread > 0 && { label: 'Mark as read', icon: 'm-check',
      onclick: async () => { await rpc('mark_read', { p_chat: c.chat_id }); loadChats(); } },
    { label: c.archived ? 'Unarchive' : 'Archive', icon: 'm-archive', on: c.archived,
      onclick: async () => { await upd('chat_members', { archived: !c.archived }, me); loadChats(); } },
    { label: 'Theme & wallpaper', icon: 'm-palette',
      onclick: async () => { await openChat(c.chat_id); (await import('./panels.js')).openChatStyle(); } },
    { sep: true },
    { label: c.type === 'dm' ? 'Delete chat' : 'Leave group', icon: 'm-trash', danger: true,
      onclick: async () => {
        if (!await confirmBox(c.type === 'dm' ? 'Delete this chat?' : 'Leave this group?', 'You can always start over later.', 'Confirm')) return;
        await rpc('leave_chat', { p_chat: c.chat_id });
        if (S.chat?.chat_id === c.chat_id) closeChat();
        loadChats();
      } },
  ];
  popMenu(items, { ...at, title: c.name || 'Chat' });
}

export function closeChat() {
  popLayer('select', 'chat');   // keep the Back-button history in step with what is on screen
  clearToasts();
  S.chatToken++; // cancel any openChat() still resolving in the background
  if (S.chat) S.pendingByChat.set(S.chat.chat_id, S.pending);
  S.pending = [];
  S.chat = null; S.msgs = []; S.selection.clear(); S.msgsReady = false;
  S.unreadSince = null; hideHighlightsBanner();
  emit('chat:changed', null);
  drop('chat');
  $('#conv-inner').hidden = true;
  $('#conv-empty').hidden = false;
  $('#app').classList.remove('on-conv');
  applySettings();
  renderAttachRow();
  renderChatList();
}

export async function openChat(chatId) {
  clearToasts();
  const c = S.chats.find(x => x.chat_id === chatId);
  if (!c) { await loadChats(); return openChat(chatId); }

  // Every call gets its own token. If a newer openChat() (or closeChat())
  // starts before this one finishes, S.chatToken moves on and every check
  // below bails out — so a slow/racing load can never overwrite what the
  // user is actually looking at with a different chat's data.
  const myToken = ++S.chatToken;

  if (c.locked && !S.unlocked.has(chatId)) {
    const pin = await promptBox('Locked chat', { label: 'PIN', type: 'password' });
    if (myToken !== S.chatToken) return;
    if (!pin) return;
    let pinOk;
    try { pinOk = await rpc('verify_chat_lock', { p_chat: chatId, p_pin: pin }); } catch (e) { return oops(e); }
    if (!pinOk) return toast('Wrong PIN.', true);
    if (myToken !== S.chatToken) return;
    S.unlocked.add(chatId);
  }

  // Switch and blank the thread *before* any network round trip. Previously
  // the old messages stayed on screen — under the new chat's name — until
  // the fetch below resolved; on a slow connection that's the "opens Mercy,
  // shows the other chat's messages" bug. Now there's never a moment where
  // a chat you're not in is still visible.
  // A staged-but-unsent photo belongs to the chat you attached it in — carry
  // it out to pendingByChat before switching, and bring in whatever (if
  // anything) is staged for the chat being opened, instead of leaving the
  // old chat's attach-row preview showing on top of the new chat.
  if (S.chat) S.pendingByChat.set(S.chat.chat_id, S.pending);
  S.pending = S.pendingByChat.get(chatId) || [];

  S.chat = c; S.msgs = []; S.members = []; S.selection.clear(); S.replyTo = null;
  S.unreadSince = null; hideHighlightsBanner();
  emit('chat:changed', chatId);   // lets a voice note in progress park itself instead of following you
  S.msgsReady = false;
  resetJumpPill();
  // This chat's own accent and wallpaper, right now, synchronously, before
  // anything paints a pixel. Per-chat appearance lives on chat_members, which
  // hasn't loaded yet at this point — so applyChatStyle() falls back to the
  // small localStorage cache written the last time this chat was open on this
  // device, then to the contact accent, then to the account's. No flash of the
  // wrong colour and no flash of the wrong wallpaper.
  applyChatStyle();
  // Synchronous, zero-latency: if this chat is already warm in memory (see
  // warmCache()/warmAllCached()), paint its real history right now, in the
  // same tick as the tap — never a blank frame before it, not even briefly.
  applyCachedThread(getMemThread(chatId));
  $('#conv-empty').hidden = true;
  $('#conv-inner').hidden = false;
  $('#app').classList.add('on-conv');
  popLayer('select');
  pushLayer('chat', closeChat);   // Back (or the back gesture) now returns to the chat list
  $('#select-bar').hidden = true;
  $('#reply-chip').hidden = true;
  renderConvHeader();
  renderThread(true);
  renderAttachRow();

  try {
    // Kick the message load off immediately, in parallel with the lookups
    // below, instead of behind them. loadMessages() paints cached history
    // (if any) with no network wait at all, so the chat's content shows up
    // the instant you tap it — member/star/bookmark context fills in
    // around it a beat later rather than gating the whole thread on itself.
    const messagesP = loadMessages();

    try {
      S.members = await sel('chat_members', { select: '*', eq: { chat_id: chatId } });
      if (myToken !== S.chatToken) return;
      // Remember when this chat was last read *before* mark_read below overwrites it: Highlights' "since you left".
      rememberUnread(chatId, S.members.find(x => x.user_id === S.me.id)?.last_read_at, c.unread);
      rememberChatStyle();
      applyChatStyle();
      await loadPeople(S.members.map(m => m.user_id));
      const [stars, marks] = await Promise.all([
        sel('stars', { eq: { user_id: S.me.id } }),
        sel('bookmarks', { eq: { user_id: S.me.id } }),
      ]);
      if (myToken !== S.chatToken) return;
      S.starred = new Set(stars.map(s => s.message_id));
      S.bookmarked = new Set(marks.map(s => s.message_id));
    } catch (e) {
      // Offline: carry on with the members, profiles and stars saved with this chat.
      if (!isNetworkError(e) && navigator.onLine !== false) throw e;
      if (myToken !== S.chatToken) return;
      const saved = getMemThread(chatId);
      if (saved?.starred) S.starred = new Set(saved.starred);
      if (saved?.bookmarked) S.bookmarked = new Set(saved.bookmarked);
    }

    renderConvHeader();
    await messagesP;
    if (myToken !== S.chatToken) return;
    // Anything still sitting in the durable send-outbox for this chat (a
    // message that failed, or hadn't gotten a response yet, before the app
    // was last closed/reloaded) belongs back in the thread now — otherwise
    // it would just silently never have existed from the person's point of
    // view, which is the opposite of "text delivery is the priority".
    mergeIntoThread(chatId);
    // Member/star/bookmark context may have landed after the first paint(s)
    // above — one cheap re-render (no re-scroll) makes sure author names,
    // stars, and bookmarks reflect it instead of waiting for the next change.
    renderThread(false);
    applyWallpaper();
    subscribeChat(chatId);
    refreshHighlightsBanner(chatId);   // not awaited: the banner must never slow the chat down
    await rpc('mark_delivered', { p_chat: chatId }).catch(() => {});
    await rpc('mark_read', { p_chat: chatId }).catch(() => {});
    if (myToken !== S.chatToken) return;
    c.unread = 0;
    renderChatList(); updateBadge();
  } catch (e) { oops(e); }
}

// Single source of truth for "who's typing right now" in a chat: entries
// older than 6s are treated as stale (in case a DELETE event was ever
// missed) so the indicator can't get stuck on forever.
function activeTypers(chatId) {
  const map = S.typing.get(chatId) || new Map();
  const now = Date.now();
  return [...map.entries()].filter(([u, ts]) => u !== S.me.id && now - ts < 6000).map(([u]) => u);
}

export function renderConvHeader() {
  const c = S.chat; if (!c) return;
  const p = person(c.other_id);
  $('#conv-name').textContent = c.name || 'Chat';
  const img = $('#conv-avatar');
  // Always something to look at, and always tappable: the header portrait is
  // the way into someone's photo and profile now, so it can't be missing.
  img.src = chatPhoto(c) || avatarData(c.name || 'Chat');
  const typers = activeTypers(c.chat_id);
  const subEl = clear($('#conv-sub'));
  if (typers.length) {
    const label = typers.length === 1 ? `${person(typers[0])?.display_name?.split(' ')[0] || 'Someone'} is typing\u2026` : `${typers.length} people typing\u2026`;
    subEl.append(h('span', { class: 'typing-dots', role: 'status', 'aria-label': label },
      h('b'), h('b'), h('b')));
  } else {
    const sub = c.type === 'dm'
      ? (lastSeenText(p) || (p?.about ?? ''))
      : S.members.map(m => m.user_id === S.me.id ? 'You' : (person(m.user_id)?.display_name || '')).filter(Boolean).slice(0, 6).join(', ');
    subEl.textContent = sub;
  }
  $('#btn-call-video').hidden = c.type === 'broadcast';
  $('#btn-call-audio').hidden = c.type === 'broadcast';
}

/* ── realtime ────────────────────────────────────────────────────────── */
export function subscribeChat(chatId) {
  channel('chat', ch => ch
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
      async ({ new: m }) => {
        if (S.msgs.some(x => x.id === m.id)) return;
        await appendMessage(m);
        if (m.sender_id !== S.me.id) {
          rpc('mark_delivered', { p_chat: chatId }).catch(() => {});
          if (document.visibilityState === 'visible') rpc('mark_read', { p_chat: chatId }).catch(() => {});
        }
      })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
      ({ new: m }) => { const i = S.msgs.findIndex(x => x.id === m.id); if (i >= 0) { S.msgs[i] = { ...S.msgs[i], ...m }; renderThread(false); } })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' },
      ({ old }) => { const i = S.msgs.findIndex(x => x.id === old.id); if (i >= 0) { S.msgs.splice(i, 1); renderThread(false); } })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'message_status' }, patchStatus)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, patchReaction)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'typing', filter: `chat_id=eq.${chatId}` },
      ({ new: t, eventType }) => {
        if (!t?.user_id || t.user_id === S.me.id) return;
        const map = S.typing.get(chatId) || new Map();
        eventType === 'DELETE' ? map.delete(t.user_id) : map.set(t.user_id, Date.now());
        S.typing.set(chatId, map);
        renderConvHeader();
      })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, () => renderThread(false)));
}

// Patches one chat row in place from a realtime message INSERT, instead of
// re-running the chat_overview() RPC (a full list query covering every chat
// the person is in) on *every single incoming message*. That refetch was
// previously unconditional — on a weak connection it meant a second full
// round trip, on top of the realtime payload that already told us
// everything needed to update the list, for every text that arrived. This
// covers the common case (a message in a chat already on the list); loadChats()
// is still used as a fallback for the rare case of a brand-new chat/group
// this device hasn't seen yet, where there's genuinely nothing local to patch.
function patchChatPreview(c, m) {
  c.last_at = m.created_at;
  c.last_kind = m.kind;
  c.last_body = m.deleted_all ? null : (m.cipher ? null : m.body);
  c.last_sender = m.sender_id;
  c.last_deleted = !!m.deleted_all;
  const amOpenAndVisible = S.chat?.chat_id === c.chat_id && document.visibilityState === 'visible';
  if (m.sender_id !== S.me.id && !amOpenAndVisible) c.unread = (c.unread || 0) + 1;
  // Mirrors chat_overview()'s own ordering (schema.sql: "order by me.pinned
  // desc, c.last_message_at desc") so a bumped chat jumps to the right spot
  // without a server round trip to confirm it.
  S.chats.sort((a, b) => (b.pinned - a.pinned) || (new Date(b.last_at) - new Date(a.last_at)));
  renderChatList();
  updateBadge();
}

export function subscribeGlobal() {
  channel('global', ch => ch
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async ({ new: m }) => {
      const c = S.chats.find(x => x.chat_id === m.chat_id);
      if (!c) await loadChats(); // genuinely new chat/group — nothing local to patch yet
      else patchChatPreview(c, m);
      if (m.sender_id === S.me.id) return;
      if (S.chat?.chat_id === m.chat_id && document.visibilityState === 'visible') return;
      const target = S.chats.find(x => x.chat_id === m.chat_id);
      if (!target || target.muted || S.settings.focus_mode || inQuietHours()) return;
      notify(target, m);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_members', filter: `user_id=eq.${S.me.id}` }, () => loadChats())
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'presence' }, async ({ new: p }) => {
      const old = S.people.get(p.user_id);
      if (old) { S.people.set(p.user_id, { ...old, is_online: p.is_online, last_seen: p.last_seen }); renderConvHeader(); }
    }));
}

export function inQuietHours() {
  const s = S.settings;
  if (!s?.quiet_from || !s?.quiet_to) return false;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  const [fh, fm] = s.quiet_from.split(':').map(Number), [th, tm] = s.quiet_to.split(':').map(Number);
  const a = fh * 60 + fm, b = th * 60 + tm;
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
}

// Sweeps the header's typing text away on its own once entries go stale,
// even if no DELETE event ever arrives for them.
setInterval(() => { if (S.chat) renderConvHeader(); }, 3000);

export function updateBadge() {
  const n = S.chats.filter(c => !c.muted && !c.archived).reduce((a, c) => a + (c.unread || 0), 0);
  const b = $('#badge-unread');
  b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n);
  document.title = n ? `(${n}) STAY` : 'STAY';
  if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge?.();
}

/* ── starting chats ───────────────────────────────────────────────────── */
export async function startDm(userId) {
  const id = await rpc('get_or_create_dm', { p_other: userId });
  await loadChats();
  setActiveNav('chats');
  S.view = 'chats'; $('#list-title').textContent = 'STAY Chat';
  renderFolders(); renderChatList();
  return openChat(id);
}

/* ── new chat sheet (the view itself lives in new-chat.js) ───────────── */
export function newChatSheet() {
  const seen = new Set();
  const recents = S.chats
    .filter(c => c.type === 'dm' && !c.archived && c.other_id && !seen.has(c.other_id) && seen.add(c.other_id))
    .slice(0, 6)
    .map(c => ({ userId: c.other_id, name: c.name || 'Chat', photo: chatPhoto(c) }));
  const view = newChatView({
    recents,
    search: q => rpc('search_people', { p_query: q }),
    onError: oops,
    onOpen: userId => { closeModal(); startDm(userId).catch(oops); },
  });
  modal(view.el);
  view.el.append(h('button', {
    class: 'btn ghost', onclick: () => { closeModal(); connectAgentSheet(); },
  }, 'Connect an AI agent'));
  view.input.focus();
}

// Registers an external agent (see AGENT-BRIDGE.md) and opens its chat.
function connectAgentSheet() {
  const nameIn = h('input', { placeholder: 'Jojo', maxlength: 40 });
  const urlIn = h('input', { placeholder: 'https://your-agent.example.com/chat', inputmode: 'url', autocapitalize: 'off' });
  const tokenIn = h('input', { type: 'password', placeholder: 'Access token', autocomplete: 'off' });
  const go = h('button', { class: 'btn primary' }, 'Connect');
  go.onclick = async () => {
    go.disabled = true;
    try {
      const { data, error } = await sb.functions.invoke('agent-bridge', {
        body: { action: 'register', name: nameIn.value, endpoint: urlIn.value, token: tokenIn.value },
      });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).error || msg; } catch { /* keep default */ }
        throw new Error(msg);
      }
      closeModal(); await loadChats(); openChat(data.chat_id);
    } catch (e) { go.disabled = false; oops(e); }
  };
  modal(
    h('h3', { class: 'display' }, 'Connect an AI agent'),
    h('p', { class: 'hint' }, 'Chats with an agent are not end-to-end encrypted: your messages are sent to the agent you connect.'),
    h('label', {}, 'Name', nameIn),
    h('label', {}, 'Agent URL', urlIn),
    h('label', {}, 'Access token', tokenIn),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Cancel'), go));
  nameIn.focus();
}

export async function newGroupFlow(type = 'group') {
  const picked = new Set();
  const nameIn = h('input', { placeholder: type === 'broadcast' ? 'List name' : 'Group name' });
  const results = h('div', { class: 'stack' });
  const search = h('input', { placeholder: 'Search people by name or email' });
  const draw = rows => {
    clear(results);
    rows.forEach(r => results.append(h('label', { class: 'member' },
      h('input', {
        type: 'checkbox', checked: picked.has(r.id),
        onchange: e => e.target.checked ? picked.add(r.id) : picked.delete(r.id),
      }), h('div', { class: 'av' }, initials(r.display_name)), r.display_name)));
  };
  search.oninput = debounce(async () => {
    if (search.value.trim().length < 1) return clear(results);
    draw(await rpc('search_people', { p_query: search.value.trim() }));
  }, 220);
  modal(
    h('h3', { class: 'display' }, type === 'broadcast' ? 'New broadcast list' : 'New group'),
    type === 'broadcast' && h('p', { class: 'hint' }, 'Everyone gets your message individually. Replies come back to you only.'),
    h('label', {}, 'Name', nameIn),
    h('label', {}, 'Members', search), results,
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Cancel'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          if (!nameIn.value.trim()) return toast('Give it a name.', true);
          try {
            const id = await rpc('create_group', {
              p_name: nameIn.value.trim(), p_members: [...picked], p_type: type,
            });
            closeModal(); await loadChats(); openChat(id);
          } catch (e) { oops(e); }
        },
      }, 'Create')));
}

export const refreshChat = debounce(() => loadChats(), 400);

// presence dot on the open chat's header photo
const sub = document.querySelector('#conv-sub');
if (sub) new MutationObserver(() => document.querySelector('#btn-conv-photo').classList.toggle('is-online', sub.textContent.trim() === 'online'))
  .observe(sub, { childList: true, characterData: true, subtree: true });
