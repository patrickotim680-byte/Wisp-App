import { pushLayer, popLayer } from './nav.js';
import { sb, rpc, sel, ins, upd, del, upload } from './db.js';
import { S, person, nameOf } from './state.js';
import { chatPhoto } from './chats.js';
import { $, h, clear, toast, oops, modal, closeModal, confirmBox, promptBox, popMenu, longPress, initials, shortWhen, clock, dur, bytes, iconEl, debounce, lastSeenText, avatarData, copyText, setActiveNav } from './util.js';
import { saveChatStyle, startStyleDraft, setStyleDraft, cancelStyleDraft, styleDraft, paintWall, WALLPAPERS, ACCENTS, toCustom } from './theme.js';
import { thumbUrl, attUrl, compressImage } from './media.js';
import { buildMediaBrowser as buildGallery } from './media-browser.js';
import { jumpTo, renderThread } from './thread.js';
import { openHighlights } from './highlights.js';
import { peek, load, drop } from './tabdata.js';

// Sub-pages (media gallery, theme & wallpaper…) reached from another panel register
// that panel's opener with sidePage(), so Back steps up one level instead of
// closing everything.
export const sidePage = back => pushLayer('side-page', back);

export function openSide(node) {
  const side = $('#side'), app = $('#app');
  if (!node) {
    popLayer('side-sub', 'side-page', 'side');
    side.hidden = true; app.classList.remove('has-side');
    // Settings (and anything else opened from the nav rail) moves the rail's
    // sliding indicator to its own tab via setActiveNav() in goto(). Closing
    // the side panel only ever hides an overlay — it never changes which
    // underlying view (chats/people/calls/saved) is actually behind it, so
    // the indicator has to be pulled back to S.view here. Without this, tab
    // order chats → settings → close left "Settings" glowing in the rail
    // while the chat list was the thing on screen.
    setActiveNav(S.view);
    return;
  }
  // animate only on first open; Settings re-renders on every tap and must
  // neither replay the slide nor jump back to the top
  const entering = side.hidden;
  side.classList.toggle('entering', entering);
  clear(side).append(node);
  side.hidden = false; app.classList.add('has-side');
  pushLayer('side', () => openSide(null));
  popLayer('side-page');   // a plain openSide() is a fresh top-level page; sidePage() re-adds it
  if (entering || !node.classList?.contains('settings-screen')) side.scrollTop = 0;
}

function filePick(accept, cb) {
  const i = h('input', { type: 'file', accept, hidden: true, onchange: e => e.target.files[0] && cb(e.target.files[0]) });
  document.body.append(i); i.click(); setTimeout(() => i.remove(), 60000);
}

const sideHead = (title, onBack, backLabel = 'Close') => h('div', { class: 'side-head' },
  h('h3', { class: 'display' }, title),
  h('button', { class: 'btn small ghost', onclick: onBack }, backLabel));

const seg = (label, control, note) => h('div', { class: 'kv' },
  h('div', {}, h('span', { style: { color: 'var(--ink)' } }, label), note && h('div', { class: 'hint' }, note)), control);

/* rows for the details panel: an icon chip, a label (+ optional note), a control */
const irow = (icon, label, control, note, tone = 'accent') => h('div', { class: 'ci-row' },
  h('span', { class: 'ci-ico', dataset: { tone } }, iconEl(icon, 17)),
  h('div', { class: 'ci-text' }, h('b', {}, label), note && h('small', {}, note)),
  h('div', { class: 'ci-ctl' }, control));
const iaction = (icon, label, note, fn, tone = 'accent', danger = false) => h('button', {
  class: 'ci-row is-action' + (danger ? ' is-danger' : ''), type: 'button', onclick: fn },
  h('span', { class: 'ci-ico', dataset: { tone } }, iconEl(icon, 17)),
  h('div', { class: 'ci-text' }, h('b', {}, label), note && h('small', {}, note)),
  h('span', { class: 'ci-go', 'aria-hidden': 'true' }, iconEl('chevron', 16)));
const igroup = (title, ...rows) => h('section', { class: 'ci-group' },
  title && h('h3', { class: 'ci-title' }, title),
  h('div', { class: 'ci-card' }, rows));

const sw = (val, fn) => {
  const b = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(!!val) });
  b.onclick = async () => {
    const n = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(n));
    try { await fn(n); } catch (e) { oops(e); b.setAttribute('aria-checked', String(!n)); }
  };
  return b;
};

/* ── photo viewer ───────────────────────────────────────────────────────
   Tapping a portrait anywhere in the app lands here. It used to land nowhere
   at all: avatars were decoration, and the only large copy of anyone's photo
   was the 84px one in the details panel. */
export function openPhotoViewer(url, name = '') {
  if (!url) return toast('No photo has been set.');
  const layer = h('div', { class: 'photo-view is-bare' });
  const close = () => {
    popLayer('photo');
    layer.classList.remove('is-open');
    removeEventListener('keydown', onKey, true);
    setTimeout(() => layer.remove(), 200);
  };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  layer.append(h('figure', { class: 'photo-frame' },
    h('img', { src: url, alt: name || 'Photo', onerror: e => { e.target.replaceWith(h('p', { class: 'hint' }, 'That photo could not be loaded.')); } })));
  layer.addEventListener('click', close); // tap anywhere
  document.body.append(layer);
  pushLayer('photo', close);
  addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => layer.classList.add('is-open'));
}

/* ── profile card ───────────────────────────────────────────────── */
export async function openProfileCard(userId) {
  let p = person(userId);
  if (!p) {
    try {
      const [fresh] = await rpc('people_info', { p_ids: [userId] });
      if (fresh) { S.people.set(userId, fresh); p = fresh; }
    } catch (e) { return oops(e); }
  }
  if (!p) return toast('That profile is not available.', true);
  const photo = p.photo_url || null;
  const act = (label, icon, fn) => h('button', { class: 'btn', onclick: async () => { closeModal(); try { await fn(); } catch (e) { oops(e); } } },
    iconEl(icon, 17), label);
  modal(
    h('div', { class: 'profile-card' },
      h('button', {
        class: 'profile-face', title: photo ? 'View photo' : 'No photo set',
        onclick: () => {
          if (!photo) return toast(`${p.display_name} has not set a photo.`);
          closeModal(); openPhotoViewer(photo, p.display_name);
        },
      }, h('img', { src: photo || avatarData(p.display_name), alt: p.display_name }),
        photo && h('span', { class: 'profile-zoom' }, iconEl('eye', 15))),
      h('b', { class: 'display' }, p.nickname || p.display_name),
      p.nickname && h('small', { class: 'hint' }, p.display_name),
      h('small', { class: 'hint' }, lastSeenText(p) || ''),
      p.about && h('p', { class: 'muted' }, p.about),
      h('div', { class: 'profile-acts' },
        act('Message', 'chat', async () => (await import('./chats.js')).startDm(p.id)),
        act('Voice', 'call', async () => {
          await (await import('./chats.js')).startDm(p.id);
          (await import('./calls.js')).startCall('audio');
        }),
        act('Video', 'video', async () => {
          await (await import('./chats.js')).startDm(p.id);
          (await import('./calls.js')).startCall('video');
        }))),
    h('div', { class: 'modal-actions' },
      p.email && h('button', { class: 'btn ghost', onclick: () => copyText(p.email) }, 'Copy email'),
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
}

/* ── theme & wallpaper for one chat ─────────────────────────────────────
   Everything in here is a draft: picking a colour or a wallpaper repaints the
   real thread behind the panel and the small preview above, and writes to
   nothing. Apply is the only thing that touches the database, and Cancel puts
   the chat back exactly as it was — including an uploaded photo, which is
   only pushed to storage once it has actually been chosen. */
export function openChatStyle() {
  const c = S.chat;
  if (!c) return toast('Open a chat first.');
  startStyleDraft();
  let pending = null;                 // { blob, url } previewing, not uploaded

  const d = () => styleDraft() || {};
  const globalWall = () => S.settings?.wallpaper_url ?? null;
  const globalDim = () => 1 - (S.settings?.wallpaper_opacity ?? 1);
  const sameWall = (a, b) => (a ?? null) === (b ?? null);

  const previewWall = h('div', { class: 'wall' });
  const preview = h('div', { class: 'style-preview' }, previewWall,
    h('div', { class: 'style-thread' },
      h('div', { class: 'msg in' }, h('div', { class: 'bub' }, 'Does this one feel right?')),
      h('div', { class: 'msg out' }, h('div', { class: 'bub' }, 'Warmer. Keep it.')),
      h('div', { class: 'msg in' }, h('div', { class: 'bub' }, 'Nothing saves until you apply.'))));

  const tiles = h('div', { class: 'wall-grid' });
  const swatches = h('div', { class: 'swatches' });
  const dimOut = h('small', { class: 'hint' });
  const dimRange = h('input', {
    type: 'range', min: 0, max: 0.8, step: 0.05,
    oninput: e => { setStyleDraft({ dim: +e.target.value }); paint(); },
  });

  function tile(label, value, node) {
    const t = h('button', {
      class: 'wall-tile' + (sameWall(d().wallpaper, value) ? ' is-on' : ''), title: label, type: 'button',
      onclick: () => {
        if (pending && value !== pending.url) { URL.revokeObjectURL(pending.url); pending = null; }
        setStyleDraft({ wallpaper: value });
        paint();
      },
    }, node || h('span', { class: 'wall' }), h('small', {}, label));
    if (!node) paintWall(t.querySelector('.wall'), value ?? globalWall(), { dim: 0, live: false });
    return t;
  }

  function paint() {
    const cur = d();
    paintWall(previewWall, cur.wallpaper ?? globalWall(), { dim: cur.dim ?? globalDim() });

    clear(tiles);
    tiles.append(tile('Account default', null));
    if (pending) tiles.append(tile('Your photo', pending.url));
    tiles.append(h('button', {
      class: 'wall-tile is-add', type: 'button', title: 'Upload a photo',
      onclick: () => filePick('image/*', async f => {
        try {
          const { blob } = await compressImage(f);
          if (pending) URL.revokeObjectURL(pending.url);
          pending = { blob, url: URL.createObjectURL(blob) };
          setStyleDraft({ wallpaper: pending.url });
          paint();
          toast('Preview only — press Apply to keep it.');
        } catch (e) { oops(e); }
      }),
    }, h('span', { class: 'wall wall-add' }, iconEl('image', 20)), h('small', {}, 'Photo')));
    WALLPAPERS.forEach(w => tiles.append(tile(w.label, 'preset:' + w.id)));

    clear(swatches);
    swatches.append(h('button', {
      class: 'swatch swatch-off' + (d().accent ? '' : ' is-on'), title: 'Account accent', type: 'button',
      onclick: () => { setStyleDraft({ accent: null }); paint(); },
    }));
    Object.entries(ACCENTS).forEach(([, a]) => {
      const val = toCustom(a);
      swatches.append(h('button', {
        class: 'swatch' + (d().accent === val ? ' is-on' : ''), title: a.label, type: 'button',
        style: { background: `oklch(${a.l} ${a.c} ${a.h})` },
        onclick: () => { setStyleDraft({ accent: val }); paint(); },
      }));
    });

    const dim = d().dim ?? globalDim();
    dimRange.value = String(dim);
    dimOut.textContent = dim > 0 ? `${Math.round(dim * 100)}% dimmed` : 'no dimming';
  }

  const done = () => { if (pending) URL.revokeObjectURL(pending.url); pending = null; };

  const cancel = () => { done(); cancelStyleDraft(); openChatInfo(); };

  const apply = async () => {
    const cur = d();
    try {
      let value = cur.wallpaper ?? null;
      if (pending && value === pending.url) {
        const path = `${S.me.id}/${crypto.randomUUID()}.webp`;
        await upload('wallpapers', path, pending.blob, 'image/webp');
        value = path;
      }
      await saveChatStyle({
        accent: cur.accent ?? null,
        wallpaper_url: value,
        wallpaper_dim: cur.dim ?? null,
      });
      done();
      toast('Applied to this chat.');
      openChatInfo();
    } catch (e) { oops(e); }
  };

  paint();
  openSide(h('div', { class: 'style-panel' },
    sideHead('Theme & wallpaper', cancel, 'Cancel'),
    h('p', { class: 'hint' }, `Only for ${c.name || 'this chat'}, and only on your side of it.`),
    preview,
    h('section', {}, h('h3', {}, 'Chat colour'), swatches,
      h('p', { class: 'hint' }, 'Overrides your account accent while this chat is open.')),
    h('section', {}, h('h3', {}, 'Wallpaper'), tiles),
    h('section', {}, seg('Dim', h('div', { class: 'range-cell' }, dimRange, dimOut),
      'Pulls the wallpaper back so text stays easy to read.')),
    h('div', { class: 'panel-actions' },
      h('button', { class: 'btn ghost', onclick: () => { setStyleDraft({ accent: null, wallpaper: null, dim: null }); paint(); } }, 'Reset'),
      h('button', { class: 'btn', onclick: cancel }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: apply }, 'Apply'))));
  sidePage(cancel);
}

/* ── the conversation overflow menu (the ⋮ in the header) ────────────── */
export function convMenu(e) {
  const c = S.chat;
  if (!c) return;
  popMenu([
    { label: c.type === 'dm' ? 'Contact info' : 'Group info', icon: c.type === 'dm' ? 'm-person' : 'people', onclick: openChatInfo },
    { label: 'Search in chat', icon: 'm-search', onclick: searchInChat },
    { label: 'Highlights', icon: 'm-highlights', onclick: () => openHighlights() },
    { label: 'Catch me up', icon: 'm-catchup', onclick: () => openDigest() },
    { sep: true },
    { label: 'Theme & wallpaper', icon: 'm-palette', onclick: openChatStyle },
    { label: 'Media & files', icon: 'm-folder', onclick: sharedMedia },
    { label: 'Export conversation', icon: 'm-export', onclick: exportChat },
    { sep: true },
    { label: 'Clear history', icon: 'm-trash', danger: true, onclick: clearHistory },
  ], { anchor: e.currentTarget, title: c.name || 'Chat' });
}

export async function clearHistory() {
  const c = S.chat;
  if (!c) return;
  if (!await confirmBox('Clear this history?', 'Only removes it for you. The other side keeps their copy.', 'Clear')) return;
  await rpc('clear_history', { p_chat: c.chat_id });
  const { loadChats } = await import('./chats.js');
  const { loadMessages } = await import('./thread.js');
  await loadMessages();
  loadChats();
}

/* ── chat details ─────────────────────────────────────────────── */
export async function openChatInfo() {
  const c = S.chat; if (!c) return;
  const p = c.type === 'dm' ? person(c.other_id) : null;
  const { openContactInfo } = await import('./contact-info.js');
  return openContactInfo(c, p);
}

/* Media & files for the open chat. The grid, the month grouping and the
   full-screen viewer live in gallery.js; this only supplies the data and says
   what "back", "show in chat" and "open a file" mean inside the app. */
export async function sharedMedia() {
  const chatId = S.chat.chat_id;
  let rows;
  try { rows = await rpc('shared_media', { p_chat: chatId }); } catch (e) { return oops(e); }
  if (S.chat?.chat_id !== chatId) return;
  // "Delete for me" lives in message_hides, which shared_media doesn't filter.
  let hidden = new Set();
  try { hidden = new Set((await sel('message_hides', { eq: { user_id: S.me.id } })).map(x => x.message_id)); } catch (e) { oops(e); }
  openSide(buildGallery({
    rows: (rows || []).filter(r => !hidden.has(r.id)),
    onDelete: async r => {
      await ins('message_hides', { message_id: r.id, user_id: S.me.id });
      const m = S.msgs.find(x => x.id === r.id);
      if (m) { m.hiddenLocal = true; renderThread(false); }
    },
    nameOf,
    getThumb: r => thumbUrl(r.attachment),
    getFull: r => attUrl(r.attachment),
    onBack: openChatInfo,
    onShowInChat: r => {
      // On a phone the details panel covers the whole chat, so it has to close
      // before there is anything on screen to scroll to.
      if (matchMedia('(max-width: 900px)').matches) openSide(null);
      requestAnimationFrame(() => jumpTo(r.id));
    },
    onOpenFile: async r => {
      try {
        const url = await attUrl(r.attachment);
        if (!url) return toast('That file is not available.', true);
        window.open(url, '_blank', 'noopener');
      } catch (e) { oops(e); }
    },
  }));
  sidePage(openChatInfo);
}

export async function exportChat() {
  try {
    const text = await rpc('export_chat_text', { p_chat: S.chat.chat_id });
    const header = `STAY export — ${S.chat.name}\n${new Date().toLocaleString()}\n${'-'.repeat(40)}\n\n`;
    const blob = new Blob([header + (text || '(empty)')], { type: 'text/plain' });
    modal(h('h3', { class: 'display' }, 'Export conversation'),
      h('p', { class: 'hint' }, 'Text file downloads directly. For PDF, print the preview and choose “Save as PDF”.'),
      h('div', { class: 'modal-actions' },
        h('a', { class: 'btn', href: URL.createObjectURL(blob), download: `${(S.chat.name || 'chat').replace(/\W+/g, '-')}.txt` }, 'Download .txt'),
        h('button', {
          class: 'btn primary', onclick: () => {
            const w = window.open('', '_blank');
            w.document.write(`<pre style="font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;padding:32px">${header}${(text || '').replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]))}</pre>`);
            w.document.title = S.chat.name || 'chat'; w.print();
          },
        }, 'Print / PDF'),
        h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
  } catch (e) { oops(e); }
}

/* ── catch me up ───────────────────────────────────────────────── */
export async function openDigest(hours = 12) {
  try {
    const d = await rpc('chat_digest', { p_chat: S.chat.chat_id, p_hours: hours });
    const max = Math.max(1, ...(d.by_hour || []).map(x => x.count));
    modal(
      h('h3', { class: 'display' }, 'Catch me up'),
      h('div', { class: 'seg' }, [6, 12, 24, 72].map(hh => h('button', {
        class: hh === hours ? 'is-on' : '', onclick: () => { closeModal(); openDigest(hh); },
      }, hh + 'h'))),
      h('div', { class: 'digest' },
        h('div', { class: 'digest-nums' },
          h('div', {}, h('b', {}, String(d.total)), h('span', {}, 'messages')),
          h('div', {}, h('b', {}, String(d.participants)), h('span', {}, 'people talking')),
          h('div', {}, h('b', {}, String(d.mentions_you)), h('span', {}, 'mentions of you')),
          d.most_active && h('div', {}, h('b', {}, d.most_active.name.split(' ')[0]), h('span', {}, `most active (${d.most_active.count})`))),
        h('div', { class: 'spark' }, (d.by_hour || []).map(x => h('i', { style: { height: (x.count / max * 100) + '%' }, title: `${x.count} at ${clock(x.hour)}` }))),
        d.unanswered?.length ? h('div', {}, h('b', {}, 'Left hanging'),
          h('div', { class: 'qlist' }, d.unanswered.slice(0, 6).map(q => h('article', { onclick: () => { closeModal(); jumpTo(q.id); } },
            h('b', {}, q.from + ': '), q.body.slice(0, 160))))) : h('p', { class: 'hint' }, 'No unanswered questions.'),
        d.links?.length ? h('div', {}, h('b', {}, 'Links'),
          h('div', { class: 'stack' }, d.links.slice(0, 8).map(u => h('a', { href: u, target: '_blank', rel: 'noopener', class: 'hint' }, u.slice(0, 70))))) : null,
        d.files?.length ? h('div', {}, h('b', {}, 'Files'),
          h('div', { class: 'stack' }, d.files.slice(0, 8).map(f => h('small', { class: 'hint' }, `${f.name || f.kind} · ${shortWhen(f.at)}`)))) : null),
      h('p', { class: 'hint' }, 'Computed in SQL over the window, no model involved. Encrypted chats cannot be summarised server-side.'),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
  } catch (e) { oops(e); }
}

/* ── list-pane views ──────────────────────────────────────────────── */

/* Show what we already have right now, then quietly check for newer. With
   nothing cached yet (prefetch still running, or it failed) it waits, as these
   tabs always did. A late answer is dropped if the list has since moved on to
   another tab, another filter, or the chat list: `title` is what the pane says
   it is, `my` is which call of this function it was. */
let listToken = 0;
async function showCached(key, title, render) {
  const my = ++listToken;
  const live = () => my === listToken && $('#list-title').textContent === title;
  const cached = peek(key);
  if (cached !== undefined) {
    render(cached);
    load(key).then(({ data, changed }) => { if (changed && live()) render(data); }).catch(() => { /* what is on screen is still right */ });
    return;
  }
  clear($('#list-body'));
  try {
    const { data } = await load(key);
    if (live()) render(data);
  } catch (e) { if (live()) oops(e); }
}

export async function viewPeople() {
  $('#list-title').textContent = 'People';
  clear($('#folders'));
  return showCached('people', 'People', people => {
    const body = clear($('#list-body'));
    const draw = (title, rows) => {
      if (!rows.length) return;
      body.append(h('div', { class: 'list-sep' }, title));
      rows.forEach(p => body.append(personRow(p)));
    };
    draw('Favourites', people.filter(p => p.favorite));
    draw('Contacts', people.filter(p => !p.favorite));
    if (!people.length) body.append(h('div', { class: 'empty' }, h('p', {}, 'No contacts yet'),
      h('p', { class: 'hint' }, 'Search above by name or email to find someone.')));
  });
}

export function personRow(p) {
  const row = h('button', {
    class: 'row',
    onclick: async () => {
      if (row.dataset.pressed) { delete row.dataset.pressed; return; }
      (await import('./chats.js')).startDm(p.id);
    },
    oncontextmenu: e => { e.preventDefault(); personMenu(p, { x: e.clientX, y: e.clientY }); },
  }, p.photo_url ? h('img', { class: 'av', src: p.photo_url }) : h('div', { class: 'av' }, initials(p.display_name)),
    h('div', { class: 'row-main' }, h('div', { class: 'row-top' }, h('span', { class: 'row-name' }, p.nickname || p.display_name)),
      h('div', { class: 'row-prev' }, p.about || lastSeenText(p) || '')),
    h('div', { class: 'row-side' }, p.favorite ? '★' : '', p.blocked ? '⛔' : ''));
  longPress(row, at => personMenu(p, at));
  return row;
}

function personMenu(p, at) {
  popMenu([
    { label: 'View profile', icon: 'person', onclick: () => openProfileCard(p.id) },
    { label: 'Message', icon: 'chat', onclick: async () => (await import('./chats.js')).startDm(p.id) },
    p.photo_url && { label: 'View photo', icon: 'image', onclick: () => openPhotoViewer(p.photo_url, p.display_name) },
  ], { ...at, title: p.nickname || p.display_name });
}

const CALL_TABS = [['all', 'All'], ['missed', 'Missed'], ['outgoing', 'Outgoing'], ['incoming', 'Incoming']];

/* Slides the single white highlight under the active filter chip. It copies the
   chip's own box (left, top, width, height) so it can never poke out of it. */
function placeCallGlow(bar, animate) {
  const on = bar.querySelector('.chip.is-on');
  const glow = bar.querySelector(':scope > .chip-glow');
  if (!on || !glow) return;
  if (!animate) glow.style.transition = 'none';
  glow.style.width = `${on.offsetWidth}px`;
  glow.style.height = `${on.offsetHeight}px`;
  glow.style.top = `${on.offsetTop}px`;
  glow.style.transform = `translateX(${on.offsetLeft}px)`;
  if (!animate) { glow.getBoundingClientRect(); glow.style.transition = ''; }
}

// keep the highlight under its chip if the width changes (rotation, split view)
addEventListener('resize', () => { const bar = $('#folders'); if (bar?.querySelector(':scope > .chip-glow')) placeCallGlow(bar, false); });

export async function viewCalls(tab = 'all') {
  $('#list-title').textContent = 'Calls';
  const bar = $('#folders');
  // Build the filter row once. Switching filters then only moves the highlight
  // instead of tearing the chips down and re-creating them on every tap.
  const fresh = !bar.querySelector(':scope > .chip-glow');
  if (fresh) {
    clear(bar);
    bar.append(h('span', { class: 'chip-glow', 'aria-hidden': 'true' }));
    CALL_TABS.forEach(([k, l]) => bar.append(
      h('button', { class: 'chip', type: 'button', dataset: { tab: k }, onclick: () => viewCalls(k) }, l)));
  }
  bar.querySelectorAll('.chip').forEach(c => {
    const on = c.dataset.tab === tab;
    c.classList.toggle('is-on', on);
    c.setAttribute('aria-pressed', String(on));
  });
  // wait one frame so the chips have a real layout before measuring them
  requestAnimationFrame(() => placeCallGlow(bar, !fresh));
  return showCached('calls', 'Calls', allRows => {
    const body = clear($('#list-body'));
    drawCalls(body, allRows, tab);
  });
}

function drawCalls(body, allRows, tab) {
  const rows = allRows.filter(r => {
    if (tab === 'all') return true;
    if (tab === 'missed') return r.state === 'missed';
    const out = r.caller_id === S.me.id;
    return tab === 'outgoing' ? out : !out;
  });
  if (!rows.length) return void body.append(h('div', { class: 'empty' },
    h('p', {}, tab === 'all' ? 'No calls yet' : `No ${tab} calls`),
    h('p', { class: 'hint' }, 'Voice and video calls you make show up here.')));
  rows.forEach(r => {
    const out = r.caller_id === S.me.id;
    // r.chats.name only exists for named group chats; for a DM it's null in
    // the raw table, so fall back to the same chat_overview() name the main
    // Chats list already resolved for this chat (person's real display name).
    const chatMeta = S.chats.find(x => x.chat_id === r.chat_id);
    const name = chatMeta?.name || r.chats?.name || (out ? 'Outgoing call' : 'Incoming call');
    const label = { missed: 'Missed', declined: 'Declined', ended: out ? 'Outgoing' : 'Incoming', accepted: 'In progress', ringing: 'Ringing', failed: 'Failed' }[r.state];
    body.append(h('button', {
      // Used to just open the chat. Now it opens a details sheet with the
      // exact call time plus message/call-back/schedule actions, so seeing
      // "who called and when" and acting on it doesn't require two taps.
      class: 'row', onclick: async () => {
        (await import('./calls.js')).openCallDetails({
          name, kind: r.kind, state: r.state, duration: r.duration,
          startedAt: r.started_at, chatId: r.chat_id, alreadyOpen: S.chat?.chat_id === r.chat_id,
        });
      },
    }, chatMeta && chatPhoto(chatMeta) ? h('img', { class: 'av', src: chatPhoto(chatMeta), alt: '' }) : h('div', { class: 'av' }, initials(name)),
      h('div', { class: 'row-main' },
        h('div', { class: 'row-top' }, h('span', { class: 'row-name' }, name)),
        h('div', { class: 'row-prev call-line' },
          h('span', { class: 'call-ico ' + (['missed', 'declined', 'failed'].includes(r.state) ? 'bad' : out ? 'out' : 'in') },
            iconEl(r.kind === 'video' ? 'video' : ['missed', 'declined', 'failed'].includes(r.state) ? 'phone-x' : 'call', 18)),
          `${r.state === 'missed' && r.kind === 'video' ? 'Missed video call' : label}${r.duration ? ' · ' + dur(r.duration) : ''}`)),
      h('div', { class: 'row-side call-side' }, shortWhen(r.started_at), iconEl('chevron', 18))));
  });
}

/* Starred, read-later and scheduled all answer "things I set aside", so they
   are one view with three tabs instead of two entries in the tab bar. */
export async function viewSaved(tab = 'starred') {
  $('#list-title').textContent = 'Saved';
  const chips = clear($('#folders'));
  [['starred', 'Starred'], ['later', 'Read later'], ['scheduled', 'Scheduled']].forEach(([k, l]) =>
    chips.append(h('button', { class: 'chip' + (tab === k ? ' is-on' : ''), onclick: () => viewSaved(k) }, l)));
  const key = tab === 'scheduled' ? 'scheduled' : tab === 'starred' ? 'starred' : 'later';
  return showCached(key, 'Saved', data => {
    const body = clear($('#list-body'));
    if (tab === 'scheduled') return renderScheduled(body, data);
    drawSaved(body, data, tab);
  });
}

function drawSaved(body, data, tab) {
  if (!data?.length) return void body.append(h('div', { class: 'empty' },
    h('p', {}, tab === 'starred' ? 'Nothing starred' : 'Nothing saved for later'),
    h('p', { class: 'hint' }, 'Hover a message and use the star or the bookmark.')));
  data.forEach(r => {
    const m = r.messages; if (!m) return;
    body.append(h('button', {
      class: 'result', onclick: async () => {
        const { openChat } = await import('./chats.js');
        await openChat(m.chat_id);
        setTimeout(() => jumpTo(m.id), 400);
      },
    }, h('b', {}, m.chats?.name || 'Chat'),
      h('span', {}, (m.body || `[${m.kind}]`).slice(0, 140)),
      h('small', {}, [nameOf(m.sender_id), shortWhen(m.created_at), r.note].filter(Boolean).join(' · '))));
  });
}

function renderScheduled(body, data) {
  // An edit changes the stored copy, so forget it before redrawing: the next
  // open then waits for the truth rather than flashing the old rows first.
  const refresh = () => { drop('scheduled'); viewSaved('scheduled'); };
  const pend = data.filter(r => r.status === 'pending');
  if (!pend.length) body.append(h('div', { class: 'empty' }, h('p', {}, 'Nothing queued'),
    h('p', { class: 'hint' }, 'Attach menu → Schedule this message.')));
  pend.forEach(r => body.append(h('div', { class: 'result' },
    h('b', {}, r.chats?.name || 'Chat'),
    h('span', {}, (r.body || '').slice(0, 140)),
    h('small', {}, `${new Date(r.send_at).toLocaleString()}${r.recurrence ? ' · repeats ' + r.recurrence : ''}`),
    h('div', { class: 'row-btns' },
      h('button', {
        class: 'btn small', onclick: async () => {
          const v = await promptBox('Edit scheduled message', { value: r.body || '' });
          if (v !== null) { await upd('scheduled_messages', { body: v }, { id: r.id }); refresh(); }
        },
      }, 'Edit'),
      h('button', {
        class: 'btn small', onclick: async () => {
          const when = await promptBox('Send at', { value: new Date(new Date(r.send_at) - new Date(r.send_at).getTimezoneOffset() * 60e3).toISOString().slice(0, 16), type: 'datetime-local' });
          if (when) { await upd('scheduled_messages', { send_at: new Date(when).toISOString() }, { id: r.id }); refresh(); }
        },
      }, 'Reschedule'),
      h('button', {
        class: 'btn small danger', onclick: async () => { await upd('scheduled_messages', { status: 'cancelled' }, { id: r.id }); refresh(); },
      }, 'Cancel')))));
  const seen = data.filter(r => r.status !== 'pending');
  if (seen.length) {
    body.append(h('div', { class: 'list-sep' }, 'History'));
    seen.slice(0, 20).forEach(r => body.append(h('div', { class: 'result' },
      h('b', {}, r.chats?.name || 'Chat'), h('span', {}, (r.body || '').slice(0, 100)),
      h('small', {}, `${r.status} · ${shortWhen(r.send_at)}`))));
  }
}

export const viewScheduled = () => viewSaved('scheduled');

/* ── search across everything ───────────────────────────────────────── */
export const runSearch = debounce(async q => {
  const { renderChatList } = await import('./chats.js');
  const body = $('#list-body');
  if (!q.trim()) { $('#list-title').textContent = 'STAY Chat'; S.view = 'chats'; return renderChatList(); }
  clear(body);
  $('#list-title').textContent = `“${q}”`;
  try {
    const [msgs, people] = await Promise.all([
      rpc('search_messages', { p_query: q, p_chat: null }),
      rpc('search_people', { p_query: q }),
    ]);
    if (people.length) {
      body.append(h('div', { class: 'list-sep' }, 'People'));
      people.forEach(p => body.append(personRow(p)));
    }
    body.append(h('div', { class: 'list-sep' }, `Messages (${msgs.length})`));
    if (!msgs.length) body.append(h('p', { class: 'hint', style: { padding: '0 16px' } }, 'No message matches. Encrypted chats are not searchable server-side.'));
    msgs.forEach(m => {
      const hl = (m.body || '').replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'), '<mark>$1</mark>');
      body.append(h('button', {
        class: 'result', onclick: async () => {
          const { openChat } = await import('./chats.js');
          await openChat(m.chat_id);
          setTimeout(() => jumpTo(m.message_id), 400);
        },
      }, h('b', {}, m.chat_name || 'Chat'), h('span', { html: hl }),
        h('small', {}, `${nameOf(m.sender_id)} · ${shortWhen(m.created_at)}`)));
    });
  } catch (e) { oops(e); }
}, 300);

export async function searchInChat() {
  const q = await promptBox('Search in this chat', { label: 'Text' });
  if (!q) return;
  const rows = await rpc('search_messages', { p_query: q, p_chat: S.chat.chat_id });
  modal(h('h3', { class: 'display' }, `${rows.length} hit${rows.length === 1 ? '' : 's'}`),
    h('div', { class: 'stack', style: { maxHeight: '50vh', overflowY: 'auto' } },
      rows.map(m => h('button', { class: 'result', onclick: () => { closeModal(); jumpTo(m.message_id); } },
        h('b', {}, nameOf(m.sender_id)), h('span', {}, (m.body || '').slice(0, 160)), h('small', {}, shortWhen(m.created_at))))),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
}
