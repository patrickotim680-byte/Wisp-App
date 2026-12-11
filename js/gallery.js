// Shared media browser, modelled on the Photos app rather than a plain thumbnail
// dump: an edge-to-edge grid grouped by month with sticky month headers, a
// filter control, a files list underneath, and a full-screen viewer that pages
// with a swipe, shows a filmstrip, and jumps back to the message in the chat.
//
// This module is deliberately pure UI. Every network and navigation dependency
// (signed URLs, "go to the message", names) is passed in by the caller, so it
// only imports util.js. panels.js wires it to the real app; the browser test
// in tests/ui/gallery.test.mjs wires it to stubs.
import { h, clear, iconEl, popMenu, dur, bytes, clock } from './util.js';

const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'long' });
const fmtMonthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export const isVisual = r => r.kind === 'image' || r.kind === 'video';

const monthKey = d => `${d.getFullYear()}-${d.getMonth()}`;
const monthLabel = d => d.getFullYear() === new Date().getFullYear() ? fmtMonth.format(d) : fmtMonthYear.format(d);

/** rows must already be newest-first. */
export function groupByMonth(rows) {
  const out = [];
  let cur = null;
  for (const r of rows) {
    const d = new Date(r.created_at), k = monthKey(d);
    if (!cur || cur.key !== k) { cur = { key: k, label: monthLabel(d), items: [] }; out.push(cur); }
    cur.items.push(r);
  }
  return out;
}

const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export function countLine(rows) {
  const photos = rows.filter(r => r.kind === 'image').length;
  const videos = rows.filter(r => r.kind === 'video').length;
  const files = rows.length - photos - videos;
  return [photos && plural(photos, 'Photo'), videos && plural(videos, 'Video'), files && plural(files, 'File')]
    .filter(Boolean).join(', ');
}

/* Load when the element is about to scroll into view. Signing 200 URLs the
   moment the panel opens (what the old code did) is a burst of 200 requests for
   a grid that shows 20 cells. */
function whenNear(el, load) {
  if (!('IntersectionObserver' in window)) { load(); return; }
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { io.disconnect(); load(); }
  }, { rootMargin: '500px' });
  io.observe(el);
}

/* A video with no poster frame stored can't go in an <img> (that renders a
   broken image); a paused <video> at 0.1s shows its first frame instead. */
function thumbNode(r, url) {
  const a = r.attachment || {};
  if (r.kind === 'video' && !a.thumb) {
    return h('video', { src: `${url}#t=0.1`, muted: true, preload: 'metadata', playsinline: true, tabindex: '-1', 'aria-hidden': 'true' });
  }
  return h('img', { src: url, alt: '', decoding: 'async', draggable: 'false' });
}

function fillThumb(host, r, getThumb) {
  whenNear(host, async () => {
    let url = null;
    try { url = await getThumb(r); } catch { /* falls through to the empty state */ }
    if (!url) { host.classList.add('is-empty'); return; }
    const node = thumbNode(r, url);
    const ready = () => host.classList.add('is-ready');
    node.addEventListener(node.tagName === 'VIDEO' ? 'loadeddata' : 'load', ready, { once: true });
    node.addEventListener('error', () => host.classList.add('is-empty'), { once: true });
    host.prepend(node);
  });
}

function fileTone(a, kind) {
  if (kind === 'voice' || kind === 'audio') return 'violet';
  const ext = (a.name?.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return 'red';
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'pages'].includes(ext)) return 'blue';
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return 'green';
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return 'orange';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'amber';
  return 'gray';
}

const svg = d => { const s = h('span', { class: 'mg-ico', 'aria-hidden': 'true' }); s.innerHTML = `<svg viewBox="0 0 24 24">${d}</svg>`; return s; };
const ICO = {
  recent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  videos: '<path class="f" d="M3 7h12v10H3zM16 11l5-4v10l-5-4z"/>',
  audio: '<path d="M9 18V5l11-2v13"/><circle class="f" cx="6" cy="18" r="3"/><circle class="f" cx="17" cy="16" r="3"/>',
  files: '<path d="M8 12l6-6a3 3 0 014 4l-8 8a5 5 0 01-7-7l8-8"/>',
};
const isAudio = r => r.kind === 'voice' || r.kind === 'audio';
const title = r => r.kind === 'voice' ? 'Voice message' : (r.attachment.name || (isAudio(r) ? 'Audio' : 'File'));
const when = r => {
  const d = new Date(r.created_at), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diff = Math.round((day(new Date()) - day(d)) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : fmtDay.format(d);
};

/**
 * @param {object} o
 * @param {Array}  o.rows           message rows that carry an attachment
 * @param {(id:string)=>string} o.nameOf
 * @param {(row)=>Promise<string|null>} o.getThumb   small image URL
 * @param {(row)=>Promise<string|null>} o.getFull    full-size URL
 * @param {()=>void} o.onBack
 * @param {(row)=>void} o.onShowInChat
 * @param {(row)=>void} o.onOpenFile
 */
export function buildGallery({ rows, nameOf, getThumb, getFull, onBack, onShowInChat, onOpenFile }) {
  const all = rows.filter(r => r.attachment).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const sets = {
    recent: all.filter(isVisual),
    photos: all.filter(r => r.kind === 'image'),
    videos: all.filter(r => r.kind === 'video'),
    audio: all.filter(isAudio),
    files: all.filter(r => !isVisual(r) && !isAudio(r)),
  };
  const names = { recent: 'Recents', photos: 'Photos', videos: 'Videos', audio: 'Music & Voice Notes', files: 'Files' };

  const thumbMemo = new Map();
  const getThumbOnce = r => {
    if (!thumbMemo.has(r.id)) thumbMemo.set(r.id, Promise.resolve().then(() => getThumb(r)).catch(() => null));
    return thumbMemo.get(r.id);
  };

  let tab = 'all', query = '';
  const picked = new Set();
  const body = h('div', { class: 'mg-body' });
  const seg = h('div', { class: 'mg-seg', role: 'tablist', 'aria-label': 'Filter media' });
  const bar = h('div', { class: 'mg-bar', hidden: true });
  const match = list => !query ? list : list.filter(r =>
    [r.attachment.name, r.body, nameOf(r.sender_id)].join(' ').toLowerCase().includes(query));

  /* one audio element, so only one track ever plays */
  let player = null, playing = null;
  const paintPlay = () => body.querySelectorAll('.mg-play').forEach(b => {
    const on = playing === b.dataset.id && player && !player.paused;
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
    b.replaceChildren(iconEl(on ? 'pause' : 'play', 16));
  });
  const toggleAudio = async r => {
    const id = String(r.id);
    if (!player) {
      player = new Audio();
      player.onplay = player.onpause = player.onended = paintPlay;
      player.ontimeupdate = () => { if (!root.isConnected) player.pause(); };
    }
    if (playing === id && !player.paused) return player.pause();
    try {
      if (playing !== id) { const url = await getFull(r); if (!url) throw new Error('no url'); player.src = url; playing = id; }
      await player.play();
    } catch { playing = null; onOpenFile(r); }
  };

  const download = async list => {
    for (const r of list) {
      const url = await getFull(r).catch(() => null);
      if (!url) continue;
      try {
        // signed URLs are cross-origin, where <a download> is ignored: go through a blob
        const blob = await (await fetch(url)).blob();
        const href = URL.createObjectURL(blob);
        const a = h('a', { href, download: r.attachment.name || `wisp-${r.id}` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 10000);
      } catch { window.open(url, '_blank', 'noopener'); }
    }
  };

  const paintBar = () => {
    const sel = all.filter(r => picked.has(r.id));
    bar.hidden = !sel.length;
    clear(bar);
    if (!sel.length) return;
    bar.append(
      h('button', { type: 'button', onclick: () => { picked.clear(); draw(); } }, 'Clear'),
      h('b', {}, `${sel.length} selected`),
      sel.length === 1 ? h('button', { type: 'button', onclick: () => onShowInChat(sel[0]) }, 'Show in chat') : null,
      h('button', { type: 'button', onclick: () => download(sel) }, 'Download'));
  };

  const tick = r => {
    const b = h('button', {
      class: 'mg-tick' + (picked.has(r.id) ? ' is-on' : ''), type: 'button',
      'aria-label': 'Select', 'aria-pressed': String(picked.has(r.id)),
      onclick: () => {
        const on = !picked.has(r.id);
        if (on) picked.add(r.id); else picked.delete(r.id);
        body.querySelectorAll('.mg-tick').forEach(t => {
          if (t.dataset.id !== String(r.id)) return;
          t.classList.toggle('is-on', on); t.setAttribute('aria-pressed', String(on));
        });
        paintBar();
      },
    });
    b.dataset.id = r.id;
    return b;
  };

  const cell = (r, list) => {
    const vid = r.kind === 'video';
    const open = h('button', {
      class: 'mg-open', type: 'button', 'aria-label': `${vid ? 'Video' : 'Photo'}, ${when(r)}`,
      onclick: () => openMediaViewer({ items: list, index: list.indexOf(r), nameOf, getFull, getThumb: getThumbOnce, onShowInChat }),
    });
    fillThumb(open, r, getThumbOnce);
    const time = h('span', {}, r.attachment.duration ? dur(r.attachment.duration) : '');
    // older videos were saved without a duration: read it off the thumbnail
    if (vid) open.addEventListener('loadedmetadata', e => { if (isFinite(e.target.duration)) time.textContent = dur(e.target.duration); }, true);
    return h('div', { class: 'mg-cell' }, open, tick(r), vid ? h('span', { class: 'mg-badge' }, iconEl('play', 10), time) : null);
  };

  const row = r => {
    const a = r.attachment, audio = isAudio(r);
    const ext = (a.name?.split('.').pop() || 'file').slice(0, 4).toUpperCase();
    const main = () => audio ? toggleAudio(r) : onOpenFile(r);
    const play = audio ? h('button', { class: 'mg-play', type: 'button', 'aria-label': 'Play', onclick: main }, iconEl('play', 16)) : tick(r);
    play.dataset.id = r.id;
    return h('div', { class: 'mg-file' },
      h('button', { class: 'mg-file-main', type: 'button', onclick: main },
        h('span', { class: 'mg-file-ico', dataset: { tone: fileTone(a, r.kind) } }, audio ? svg(ICO.audio) : ext),
        h('span', { class: 'mg-file-text' }, h('b', {}, title(r)),
          h('small', {}, [a.size ? bytes(a.size) : null, when(r)].filter(Boolean).join(' • ')))),
      play,
      h('button', {
        class: 'mg-more', type: 'button', 'aria-label': 'More options',
        onclick: e => popMenu([
          { label: 'Show in chat', icon: 'chat-dots', onclick: () => onShowInChat(r) },
          { label: 'Download', icon: 'download', onclick: () => download([r]) },
          { label: picked.has(r.id) ? 'Deselect' : 'Select', icon: 'check', onclick: () => { if (!picked.delete(r.id)) picked.add(r.id); draw(); } },
        ], { anchor: e.currentTarget }),
      }, iconEl('dots', 20)));
  };

  const isList = k => k === 'audio' || k === 'files';
  const section = k => {
    const list = match(sets[k]);
    const content = !list.length
      ? h('p', { class: 'mg-none' }, query ? 'No matches' : `No ${k === 'audio' ? 'music or voice notes' : k === 'recent' ? 'recent media' : k} yet`)
      : isList(k) ? h('div', { class: 'mg-files' }, row(list[0]))
        : h('div', { class: 'mg-strip' }, list.slice(0, 20).map(r => cell(r, list)));
    return h('div', { class: 'mg-sec' },
      h('div', { class: 'mg-sec-head' }, svg(ICO[k]),
        h('h4', {}, names[k], h('span', { class: 'mg-n' }, list.length.toLocaleString())),
        h('button', { type: 'button', class: 'mg-all', onclick: () => go(k) }, 'See all', iconEl('chevron', 14))),
      content);
  };

  const draw = () => {
    clear(body);
    if (tab === 'all') Object.keys(sets).forEach(k => body.append(section(k)));
    else {
      const list = match(sets[tab]);
      groupByMonth(list).forEach(g => body.append(h('div', { class: 'mg-month' },
        h('h4', { class: 'mg-month-title' }, g.label),
        isList(tab) ? h('div', { class: 'mg-files' }, g.items.map(row))
          : h('div', { class: 'mg-grid' }, g.items.map(r => cell(r, list))))));
      body.append(h('p', { class: 'mg-count' }, `${list.length.toLocaleString()} ${list.length === 1 ? 'item' : 'items'}`));
    }
    paintPlay(); paintBar();
  };

  const go = k => {
    tab = k;
    clear(seg);
    [['all', 'All'], ['photos', 'Photos'], ['videos', 'Video'], ['audio', 'Music & Voice'], ['files', 'Files']].forEach(([key, label]) =>
      seg.append(h('button', {
        class: 'mg-tab' + (key === tab ? ' is-on' : ''), type: 'button', role: 'tab', 'aria-selected': String(key === tab),
        onclick: () => go(key),
      }, label)));
    draw();
    root.scrollIntoView?.({ block: 'start' });
  };

  const search = h('input', {
    class: 'mg-search', type: 'search', placeholder: 'Search name, caption or sender', 'aria-label': 'Search media', hidden: true,
    oninput: e => { query = e.target.value.trim().toLowerCase(); draw(); },
  });

  const root = h('div', { class: 'mg' },
    h('div', { class: 'mg-top' },
      h('div', { class: 'mg-head' },
        h('button', { class: 'mg-back', type: 'button', onclick: () => { player?.pause(); onBack(); } }, 'Cancel'),
        h('h3', { class: 'mg-title' }, 'Media'),
        h('button', {
          class: 'mg-find', type: 'button', 'aria-label': 'Search',
          onclick: () => { search.hidden = !search.hidden; if (search.hidden) { search.value = query = ''; draw(); } else search.focus(); },
        }, iconEl('search', 22))),
      search, seg),
    body, bar);
  go('all');
  return root;
}

/* ── full-screen viewer ───────────────────────────────────────────────── */
export function openMediaViewer({ items, index = 0, nameOf, getFull, getThumb, onShowInChat }) {
  if (!items.length) return null;
  const prevFocus = document.activeElement;
  const layer = h('div', { class: 'mgv', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Media viewer' });
  const nameEl = h('b', { class: 'mgv-name' });
  const whenEl = h('small', { class: 'mgv-when' });
  const track = h('div', { class: 'mgv-track', tabindex: '-1' });
  const strip = h('div', { class: 'mgv-strip', role: 'listbox', 'aria-label': 'All media' });
  const capEl = h('p', { class: 'mgv-cap', hidden: true });
  const dl = h('a', { class: 'mgv-btn', title: 'Open full size', 'aria-label': 'Open full size', target: '_blank', rel: 'noopener', 'aria-disabled': 'true' }, iconEl('download', 20));
  let cur = -1, raf = 0, closed = false, settleUntil = 0, settleT = 0;
  const pages = [], thumbs = [], urls = [];

  const stopVideos = except => pages.forEach((p, i) => { if (i !== except) p.querySelectorAll('video').forEach(v => v.pause()); });

  const loadPage = async i => {
    const page = pages[i];
    if (!page || page.dataset.state) return;
    page.dataset.state = 'loading';
    const r = items[i], vid = r.kind === 'video';
    try {
      const [thumb, full] = await Promise.all([
        Promise.resolve().then(() => getThumb(r)).catch(() => null),
        getFull(r),
      ]);
      if (closed) return;
      if (!full) throw new Error('no url');
      urls[i] = full;
      if (i === cur) { dl.href = full; dl.removeAttribute('aria-disabled'); }
      let node;
      if (vid) {
        node = h('video', { src: full, controls: true, playsinline: true, preload: 'metadata', poster: r.attachment?.thumb ? thumb : null });
        node.addEventListener('loadeddata', () => page.classList.add('is-ready'), { once: true });
      } else {
        // The small image is already cached by the grid, so it paints at once;
        // the full-size one replaces it when it has finished decoding.
        node = h('img', { src: thumb || full, alt: '', draggable: 'false' });
        page.classList.add('is-ready');
        if (thumb && thumb !== full) {
          const big = new Image();
          big.onload = () => { if (!closed) node.src = full; };
          big.src = full;
        }
      }
      node.addEventListener('error', () => { page.dataset.state = 'error'; page.replaceChildren(h('p', { class: 'mgv-err' }, 'This could not be loaded.')); page.classList.add('is-ready'); });
      page.append(node);
      page.dataset.state = 'ready';
    } catch {
      page.dataset.state = 'error';
      page.replaceChildren(h('p', { class: 'mgv-err' }, 'This could not be loaded.'));
      page.classList.add('is-ready');
    }
  };

  const resetZoom = () => {
    layer.classList.remove('is-zoomed');
    pages.forEach(p => p.classList.remove('zoomed'));
  };

  const setIndex = i => {
    if (i === cur || i < 0 || i >= items.length) return;
    cur = i;
    resetZoom();
    const r = items[i];
    const d = new Date(r.created_at);
    nameEl.textContent = nameOf(r.sender_id) || '';
    whenEl.textContent = `${fmtDay.format(d)} · ${clock(d)}`;
    const cap = (r.body || '').trim();
    capEl.hidden = !cap; capEl.textContent = cap;
    if (urls[i]) { dl.href = urls[i]; dl.removeAttribute('aria-disabled'); } else { dl.removeAttribute('href'); dl.setAttribute('aria-disabled', 'true'); }
    thumbs.forEach((t, j) => { t.classList.toggle('on', j === i); t.setAttribute('aria-selected', String(j === i)); });
    const t = thumbs[i];
    if (t) strip.scrollTo({ left: t.offsetLeft - (strip.clientWidth - t.offsetWidth) / 2, behavior: 'smooth' });
    stopVideos(i);
    [i, i + 1, i - 1].forEach(loadPage);
  };

  const syncFromScroll = () => {
    const w = track.clientWidth;
    if (w) setIndex(Math.round(track.scrollLeft / w));
  };
  // A programmatic glide (filmstrip tap, arrow key) passes through every page on
  // the way; those are not places the person stopped, so they are not loaded.
  const goto = (i, smooth = true) => {
    const c = Math.max(0, Math.min(items.length - 1, i));
    if (smooth) { settleUntil = Date.now() + 650; clearTimeout(settleT); settleT = setTimeout(syncFromScroll, 700); }
    track.scrollTo({ left: c * track.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
    setIndex(c);
  };

  items.forEach((r, i) => {
    const page = h('div', { class: 'mgv-page' });
    page.addEventListener('click', e => {
      if (e.target.closest('video, .mgv-err')) return;
      layer.classList.toggle('chrome-off');
    });
    page.addEventListener('dblclick', e => {
      const img = e.target.closest('img');
      if (!img) return;
      const on = !page.classList.contains('zoomed');
      if (!on) { page.classList.remove('zoomed'); layer.classList.remove('is-zoomed'); return; }
      const rect = img.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width, fy = (e.clientY - rect.top) / rect.height;
      page.classList.add('zoomed'); layer.classList.add('is-zoomed');
      page.scrollLeft = fx * img.offsetWidth - page.clientWidth / 2;
      page.scrollTop = fy * img.offsetHeight - page.clientHeight / 2;
    });
    pages.push(page);
    track.append(page);

    const t = h('button', {
      class: 'mgv-thumb' + (r.kind === 'video' ? ' is-video' : ''), type: 'button', role: 'option',
      'aria-label': `${r.kind === 'video' ? 'Video' : 'Photo'} ${i + 1} of ${items.length}`, onclick: () => goto(i),
    });
    fillThumb(t, r, getThumb);
    thumbs.push(t);
    strip.append(t);
  });

  track.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { if (Date.now() >= settleUntil) syncFromScroll(); });
  }, { passive: true });

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(settleT);
    removeEventListener('keydown', onKey, true);
    stopVideos(-1);
    layer.classList.remove('is-open');
    setTimeout(() => layer.remove(), 220);
    try { prevFocus?.focus?.({ preventScroll: true }); } catch { /* element is gone */ }
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goto(cur + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); goto(cur - 1); }
  };

  layer.append(
    h('div', { class: 'mgv-bar' },
      h('button', { class: 'mgv-btn', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: close }, iconEl('back', 22)),
      h('div', { class: 'mgv-who' }, nameEl, whenEl),
      h('button', {
        class: 'mgv-btn', type: 'button', title: 'Show in chat', 'aria-label': 'Show in chat',
        onclick: () => { const r = items[cur]; close(); onShowInChat(r); },
      }, iconEl('chat', 20)),
      dl),
    track,
    h('div', { class: 'mgv-foot' }, capEl, items.length > 1 ? strip : null));

  document.body.append(layer);
  addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => {
    layer.classList.add('is-open');
    goto(index, false);
    track.focus({ preventScroll: true });
  });
  return { close, goto, layer };
}
