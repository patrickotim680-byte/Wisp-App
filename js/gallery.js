import { floatVideo } from './player.js';
// Shared media browser, modelled on the Photos app rather than a plain thumbnail
// dump: an edge-to-edge grid grouped by month with sticky month headers, a
// filter control, a files list underneath, and a full-screen viewer that pages
// with a swipe, shows a filmstrip, and jumps back to the message in the chat.
//
// This module is deliberately pure UI. Every network and navigation dependency
// (signed URLs, "go to the message", names) is passed in by the caller, so it
// only imports util.js. panels.js wires it to the real app; the browser test
// in tests/ui/gallery.test.mjs wires it to stubs.
import { h, clear, iconEl, dur, bytes, clock } from './util.js';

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

export function fillThumb(host, r, getThumb) {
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

function cell(r, getThumb, open) {
  const a = r.attachment || {};
  const vid = r.kind === 'video';
  const btn = h('button', {
    class: 'mg-cell' + (vid ? ' is-video' : ''), type: 'button',
    'aria-label': `${vid ? 'Video' : 'Photo'}, ${fmtDay.format(new Date(r.created_at))}`,
    onclick: () => open(r),
  });
  fillThumb(btn, r, getThumb);
  if (vid) btn.append(h('span', { class: 'mg-badge' }, iconEl('play', 11), a.duration ? h('span', {}, dur(a.duration)) : null));
  return btn;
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

function fileRow(r, open) {
  const a = r.attachment || {};
  const audio = r.kind === 'voice' || r.kind === 'audio';
  const ext = (a.name?.split('.').pop() || 'file').slice(0, 4).toUpperCase();
  const meta = [a.size ? bytes(a.size) : null, a.duration ? dur(a.duration) : null, fmtDay.format(new Date(r.created_at))]
    .filter(Boolean).join(' · ');
  return h('button', { class: 'mg-file', type: 'button', onclick: () => open(r) },
    h('span', { class: 'mg-file-ico', dataset: { tone: fileTone(a, r.kind) } }, audio ? iconEl('mic', 20) : ext),
    h('span', { class: 'mg-file-text' },
      h('b', {}, r.kind === 'voice' ? 'Voice message' : (a.name || (audio ? 'Audio' : 'File'))),
      h('small', {}, meta)),
    h('span', { class: 'mg-file-go', 'aria-hidden': 'true' }, iconEl('chevron', 16)));
}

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
  const visual = all.filter(isVisual);
  const files = all.filter(r => !isVisual(r));
  const photos = visual.filter(r => r.kind === 'image');
  const videos = visual.filter(r => r.kind === 'video');

  // Switching filters redraws the grid; without this every switch would sign
  // every visible thumbnail again.
  const thumbMemo = new Map();
  const getThumbOnce = r => {
    if (!thumbMemo.has(r.id)) thumbMemo.set(r.id, Promise.resolve().then(() => getThumb(r)).catch(() => null));
    return thumbMemo.get(r.id);
  };

  let filter = 'all';
  const body = h('div', { class: 'mg-body' });
  const seg = h('div', { class: 'mg-seg', role: 'tablist', 'aria-label': 'Filter media' });
  const tabs = [
    ['all', 'All', all.length],
    ['photos', 'Photos', photos.length],
    ['videos', 'Videos', videos.length],
    ['files', 'Files', files.length],
  ].filter(([k, , n]) => k === 'all' || n > 0);

  const openViewer = (list, r) => openMediaViewer({
    items: list, index: Math.max(0, list.indexOf(r)), nameOf, getFull, getThumb: getThumbOnce, onShowInChat,
  });

  const draw = () => {
    clear(body);
    const vis = filter === 'photos' ? photos : filter === 'videos' ? videos : filter === 'files' ? [] : visual;
    const fls = filter === 'all' || filter === 'files' ? files : [];
    groupByMonth(vis).forEach(g => body.append(h('div', { class: 'mg-month' },
      h('h4', { class: 'mg-month-title' }, g.label),
      h('div', { class: 'mg-grid' }, g.items.map(r => cell(r, getThumbOnce, x => openViewer(vis, x)))))));
    if (fls.length) {
      if (vis.length) body.append(h('div', { class: 'mg-divider' }, 'Files'));
      groupByMonth(fls).forEach(g => body.append(h('div', { class: 'mg-month' },
        h('h4', { class: 'mg-month-title' }, g.label),
        h('div', { class: 'mg-files' }, g.items.map(r => fileRow(r, onOpenFile))))));
    }
    const shown = [...vis, ...fls];
    if (shown.length) body.append(h('p', { class: 'mg-count' }, countLine(shown)));
  };

  const paintSeg = () => {
    clear(seg);
    tabs.forEach(([k, label]) => seg.append(h('button', {
      class: 'mg-tab' + (k === filter ? ' is-on' : ''), type: 'button', role: 'tab', 'aria-selected': String(k === filter),
      onclick: () => { filter = k; paintSeg(); draw(); root.scrollIntoView?.({ block: 'start' }); },
    }, label)));
  };

  const root = h('div', { class: 'mg' },
    h('div', { class: 'mg-top' },
      h('div', { class: 'mg-head' },
        h('button', { class: 'mg-back', type: 'button', onclick: onBack, 'aria-label': 'Back' }, iconEl('back', 20), h('span', {}, 'Back')),
        h('h3', { class: 'mg-title' }, 'Media'),
        h('span', { class: 'mg-head-gap', 'aria-hidden': 'true' })),
      tabs.length > 1 ? seg : null),
    body);

  if (!all.length) {
    body.append(h('div', { class: 'mg-empty' },
      h('span', { class: 'mg-empty-ico', 'aria-hidden': 'true' }, iconEl('image', 30)),
      h('b', {}, 'No media yet'),
      h('p', {}, 'Photos, videos and files shared in this chat will show up here.')));
  } else { paintSeg(); draw(); }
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
        const video = node;
        page.append(h('button', { type: 'button', class: 'pip-open', onclick: e => {
          e.stopPropagation();
          const at = video.currentTime;
          video.pause(); close(); floatVideo(full, at);
        } }, 'Picture in picture'));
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
