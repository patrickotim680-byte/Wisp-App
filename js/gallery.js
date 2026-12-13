import { floatVideo } from './player.js';
import { pushLayer, popLayer } from './nav.js';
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
import { spring, SPRINGS } from './spring.js';
import { reduced } from './motion.js';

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

/* Which on-screen element shows a given row. The viewer grows out of it (and
   shrinks back into it), so it has to find it without the grids passing it in:
   both grids already call fillThumb(), so that is where it is recorded. */
const hostsByRow = new WeakMap();
function originFor(r) {
  for (const host of hostsByRow.get(r) || []) {
    if (host.isConnected && !host.closest('.mgv')) return host;
  }
  // The chat redraws its bubbles (and swaps the row objects) on every status
  // tick, so also find the picture by message id: the viewer must grow out of,
  // and shrink back into, whichever bubble is on screen right now.
  if (r.id != null) {
    for (const host of document.querySelectorAll('[data-media-id]')) {
      if (host.dataset.mediaId === String(r.id) && host.isConnected && !host.closest('.mgv')) return host;
    }
  }
  return null;
}

export function fillThumb(host, r, getThumb) {
  let hosts = hostsByRow.get(r);
  if (!hosts) hostsByRow.set(r, hosts = new Set());
  hosts.add(host);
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


/* ── full-screen viewer ───────────────────────────────────────────────────
   Photos are treated as physical cards floating in front of a dark room, not
   as flat slides on a strip:

   · the strip is driven by the finger directly and released into a spring, so
     a flick carries its speed (several pages if it is fast) and a grab
     mid-glide stops it dead, like catching something;
   · the card in focus is lifted (full size, deep shadow); the ones either side
     sit back (smaller, dimmer, turned slightly) and rise as they arrive;
   · tapping a thumbnail grows that same picture out of its cell; closing, or
     dragging it down, shrinks it back into the cell it came from;
   · a picture blurs into focus once its full-size file has arrived.

   Everything moves with transform and opacity, driven from one place, and the
   whole thing steps aside for "reduce motion". */
const RADIUS = 12;           // corner radius of a card at rest, px
const SIDE_SCALE = 0.12;     // how much smaller a card one page away sits
const SIDE_TURN = 9;         // and how far it is turned, degrees
const ZOOM = 2.5;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const calm = () => reduced() || document.documentElement.dataset.motion === 'reduce';
const inView = r => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && r.width > 4 && r.height > 4;

/* iOS-style edge resistance: the further past the end, the harder it pulls back. */
const rubber = over => (1 - 1 / (over * 0.55 + 1)) * 0.6;

/* Finger speed from the last ~100ms of movement (px/s). */
function fingerVelocity(samples) {
  const last = samples[samples.length - 1];
  let first = last;
  for (const s of samples) { if (last.t - s.t <= 100) { first = s; break; } }
  const dt = (last.t - first.t) / 1000;
  return dt > 0.008 ? { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt } : { x: 0, y: 0 };
}

const decoded = img => (img.decode ? img.decode().then(() => true, () => img.complete && img.naturalWidth > 0)
  : new Promise(res => {
    if (img.complete) return res(img.naturalWidth > 0);
    img.addEventListener('load', () => res(true), { once: true });
    img.addEventListener('error', () => res(false), { once: true });
  }));

/* `minimal` is the in-chat viewer: just the picture on black, no bars, no
   buttons, no filmstrip. Tap anywhere (or pull it away) and it shrinks back
   into the bubble it came from. */
export function openMediaViewer({ items, index = 0, nameOf, getFull, getThumb, onShowInChat = () => {}, minimal = false }) {
  if (!items.length) return null;
  const n = items.length;
  const prevFocus = document.activeElement;
  const layer = h('div', { class: 'mgv is-flying' + (minimal ? ' is-minimal' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Media viewer' });
  const nameEl = h('b', { class: 'mgv-name' });
  const whenEl = h('small', { class: 'mgv-when' });
  const track = h('div', { class: 'mgv-track', tabindex: '-1' });
  const strip = h('div', { class: 'mgv-strip', role: 'listbox', 'aria-label': 'All media' });
  const capEl = h('p', { class: 'mgv-cap', hidden: true });
  const dl = h('a', { class: 'mgv-btn', title: 'Open full size', 'aria-label': 'Open full size', target: '_blank', rel: 'noopener', 'aria-disabled': 'true' }, iconEl('download', 20));

  let cur = -1, closed = false, pos = clamp(index, 0, n - 1), W = 0, H = 0;
  let posAnim = null, flight = null, g = null, tapT = 0, lastTap = null, swallowClick = false;
  const hidden = new Set();
  const pages = [], cards = [], medias = [], thumbs = [], urls = [], st = [], arWait = [];

  /* ── per-card pose ─────────────────────────────────────────────────── */
  // x,y,s: the person's own movement (drag-to-dismiss, zoom/pan); lift scales
  // the shadow; fade is for the fly-away; cx/cy/r are the crop used while a card
  // is shrunk into a (square, cropped) grid cell.
  const poseOf = i => ({ x: st[i].x, y: st[i].y, s: st[i].s, cx: 0, cy: 0, r: RADIUS });

  const paint = j => {
    const s = st[j], card = cards[j];
    if (!card) return;
    const d = j - pos, a = Math.min(1, Math.abs(d));
    const fs = 1 - SIDE_SCALE * a;
    const turn = clamp(d, -1, 1) * -SIDE_TURN;
    card.style.transform = `translate3d(${s.x}px,${s.y}px,0) rotateY(${turn}deg) scale(${s.s * fs})`;
    card.style.opacity = String((1 - 0.5 * a) * s.fade);
    card.style.setProperty('--lift', String(((1 - a) * s.lift).toFixed(3)));
  };

  const paintAround = () => {
    const lo = Math.max(0, Math.floor(pos) - 2), hi = Math.min(n - 1, Math.ceil(pos) + 2);
    for (let j = lo; j <= hi; j++) paint(j);
  };

  const setPos = p => {
    pos = p;
    track.style.transform = `translate3d(${-pos * W}px,0,0)`;
    paintAround();
  };

  const setVars = (bg, ui) => {
    layer.style.setProperty('--bg', bg.toFixed(3));
    layer.style.setProperty('--ui', ui.toFixed(3));
  };

  /* ── sizing: each card takes the picture's own proportions ─────────── */
  const fit = i => {
    const s = st[i];
    if (!s.ar || s.dead) return;
    const page = pages[i], cs = getComputedStyle(page);
    const aw = W - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = H - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    s.cw = Math.min(aw, ah * s.ar);
    s.ch = s.cw / s.ar;
    cards[i].style.width = `${s.cw}px`;
    cards[i].style.height = `${s.ch}px`;
  };
  const setAR = (i, w, hh) => {
    const s = st[i];
    if (s.known || !w || !hh) return;
    s.known = true;
    s.ar = w / hh;
    fit(i);
    pages[i].classList.add('is-sized');
    arWait[i].resolve();
  };
  const measure = () => { W = layer.clientWidth; H = layer.clientHeight; };

  /* ── loading: soft preview at once, sharp picture resolves over it ─── */
  const reveal = (img, animate) => {
    if (!animate) img.classList.add('is-instant');
    // a frame between inserting and classing, or the transition never runs
    requestAnimationFrame(() => img.classList.add('is-sharp'));
  };

  const stopVideos = except => pages.forEach((p, i) => { if (i !== except) p.querySelectorAll('video').forEach(v => v.pause()); });

  const failPage = (i) => {
    const page = pages[i];
    st[i].dead = true;
    st[i].ar = st[i].ar || 1;
    page.dataset.state = 'error';
    page.replaceChildren(h('p', { class: 'mgv-err' }, 'This could not be loaded.'));
    page.classList.add('is-ready', 'is-sized');
    arWait[i].resolve();
  };

  const loadPage = async i => {
    const page = pages[i];
    if (!page || page.dataset.state) return;
    page.dataset.state = 'loading';
    const r = items[i], vid = r.kind === 'video', media = medias[i];
    const t0 = performance.now();
    try {
      const [thumb, full] = await Promise.all([
        Promise.resolve().then(() => getThumb(r)).catch(() => null),
        getFull(r),
      ]);
      if (closed) return;
      if (!full) throw new Error('no url');
      urls[i] = full;
      if (i === cur) { dl.href = full; dl.removeAttribute('aria-disabled'); }

      if (vid) {
        const node = h('video', { src: full, controls: true, playsinline: true, preload: 'metadata', poster: r.attachment?.thumb ? thumb : null });
        node.addEventListener('loadedmetadata', () => setAR(i, node.videoWidth, node.videoHeight), { once: true });
        node.addEventListener('loadeddata', () => page.classList.add('is-ready'), { once: true });
        node.addEventListener('error', () => failPage(i), { once: true });
        media.append(node);
        page.append(h('button', { type: 'button', class: 'pip-open', onclick: e => {
          e.stopPropagation();
          const at = node.currentTime;
          node.pause(); close(); floatVideo(full, at);
        } }, 'Picture in picture'));
        if (r.attachment?.thumb && thumb) {
          const p = new Image();
          p.onload = () => setAR(i, p.naturalWidth, p.naturalHeight);
          p.src = thumb;
        }
        page.dataset.state = 'ready';
        return;
      }

      // The grid has usually fetched this very file already, so a cache hit
      // appears sharp at once. Only a picture that really had to be waited for
      // is blurred in, so the shared-element flight starts from a clean cell.
      const distinct = thumb && thumb !== full;
      const first = h('img', { class: 'mgv-img', src: distinct ? thumb : full, alt: '', draggable: 'false' });
      media.append(first);
      if (!await decoded(first)) throw new Error('decode');
      if (closed) return;
      setAR(i, first.naturalWidth, first.naturalHeight);
      page.classList.add('is-ready');
      reveal(first, !distinct && performance.now() - t0 > 140);

      if (distinct) {
        const sharp = h('img', { class: 'mgv-img', src: full, alt: '', draggable: 'false' });
        sharp.addEventListener('error', () => sharp.remove(), { once: true });
        media.append(sharp);
        if (await decoded(sharp) && !closed) reveal(sharp, true);
      }
      page.dataset.state = 'ready';
    } catch {
      if (!closed) failPage(i);
    }
  };

  /* ── navigation ─────────────────────────────────────────────────────── */
  const resetZoom = () => {
    layer.classList.remove('is-zoomed');
    st.forEach((s, j) => { if (s.s !== 1 || s.x || s.y) { s.x = 0; s.y = 0; s.s = 1; paint(j); } });
  };

  const setIndex = i => {
    if (i === cur || i < 0 || i >= n) return;
    cur = i;
    resetZoom();
    pages.forEach((p, j) => p.classList.toggle('is-cur', j === i));
    const r = items[i];
    const d = new Date(r.created_at);
    nameEl.textContent = nameOf(r.sender_id) || '';
    whenEl.textContent = `${fmtDay.format(d)} · ${clock(d)}`;
    const cap = (r.body || '').trim();
    capEl.hidden = !cap; capEl.textContent = cap;
    if (urls[i]) { dl.href = urls[i]; dl.removeAttribute('aria-disabled'); } else { dl.removeAttribute('href'); dl.setAttribute('aria-disabled', 'true'); }
    thumbs.forEach((t, j) => { t.classList.toggle('on', j === i); t.setAttribute('aria-selected', String(j === i)); });
    const t = thumbs[i];
    if (t) strip.scrollTo({ left: t.offsetLeft - (strip.clientWidth - t.offsetWidth) / 2, behavior: calm() ? 'instant' : 'smooth' });
    stopVideos(i);
    [i, i + 1, i - 1].forEach(loadPage);
  };

  const glideTo = (target, velocity = 0) => {
    posAnim?.stop();
    if (calm()) { setPos(target); return; }
    posAnim = spring({ from: pos, to: target, velocity, ...SPRINGS.glide, restDelta: 0.0008 }, setPos);
  };

  // The strip moves to the page immediately; the page is "current" as soon as
  // that is where the glide is headed, so its name and picture are ready on arrival.
  const goto = (i, smooth = true) => {
    const c = clamp(i, 0, n - 1);
    if (smooth) glideTo(c); else { posAnim?.stop(); setPos(c); }
    setIndex(c);
  };

  /* ── shared-element flight ──────────────────────────────────────────── */
  /* Where the card sits on screen when it is at rest. */
  const layoutBox = i => {
    const pr = pages[i].getBoundingClientRect(), cs = getComputedStyle(pages[i]);
    const pl = parseFloat(cs.paddingLeft), pt = parseFloat(cs.paddingTop);
    const w = pr.width - pl - parseFloat(cs.paddingRight), hh = pr.height - pt - parseFloat(cs.paddingBottom);
    return { cx: pr.left + pl + w / 2, cy: pr.top + pt + hh / 2 };
  };

  /* The pose that makes card i look exactly like its grid cell: scaled so the
     picture covers the cell, centred on it, and cropped to the cell's box. */
  const originPose = i => {
    const s = st[i], host = originFor(items[i]);
    if (!host || !s.cw) return null;
    const c = host.getBoundingClientRect();
    if (!inView(c)) return null;
    const L = layoutBox(i);
    const s0 = Math.max(c.width / s.cw, c.height / s.ch);
    return {
      host,
      x: c.left + c.width / 2 - L.cx, y: c.top + c.height / 2 - L.cy, s: s0,
      cx: Math.max(0, (s.cw - c.width / s0) / 2), cy: Math.max(0, (s.ch - c.height / s0) / 2),
      r: (parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0) / s0,
    };
  };

  const hideHost = host => { if (host) { host.style.visibility = 'hidden'; hidden.add(host); } };
  const showHosts = () => { hidden.forEach(el => { el.style.visibility = ''; }); hidden.clear(); };

  const endFlight = i => {
    flight = null;
    medias[i].style.clipPath = '';
    medias[i].style.borderRadius = '';
    layer.classList.remove('is-flying');
  };

  /* Spring a card from pose A to pose B (position, scale and crop together).
     `vars(t)` returns [backdrop, chrome] opacity along the way. */
  const fly = (i, A, B, { velocity = 0, cfg = SPRINGS.flight, vars, lift = [1, 1], fade = [1, 1] }) => {
    posAnim?.stop();
    flight?.stop();
    layer.classList.add('is-flying');
    const s = st[i], media = medias[i];
    media.style.borderRadius = '0';
    const frame = t => {
      s.x = lerp(A.x, B.x, t); s.y = lerp(A.y, B.y, t); s.s = lerp(A.s, B.s, t);
      s.lift = clamp(lerp(lift[0], lift[1], t), 0, 1);
      s.fade = clamp(lerp(fade[0], fade[1], t), 0, 1);
      const cx = Math.max(0, lerp(A.cx, B.cx, t)), cy = Math.max(0, lerp(A.cy, B.cy, t)), r = Math.max(0, lerp(A.r, B.r, t));
      media.style.clipPath = `inset(${cy.toFixed(2)}px ${cx.toFixed(2)}px round ${r.toFixed(2)}px)`;
      paint(i);
      const [bg, ui] = vars(clamp(t, 0, 1));
      setVars(bg, ui);
    };
    frame(0);
    const run = spring({ from: 0, to: 1, velocity, ...cfg, restDelta: 0.0015 }, frame);
    flight = run;
    return run.finished;
  };

  /* ── closing ────────────────────────────────────────────────────────── */
  function finish() {
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', onResize);
    showHosts();
    layer.remove();
    try { prevFocus?.focus?.({ preventScroll: true }); } catch { /* element is gone */ }
  }

  function close(velocity = 0) {
    if (closed) return;
    closed = true;
    popLayer('viewer');
    clearTimeout(tapT);
    stopVideos(-1);
    posAnim?.stop();
    flight?.stop();
    layer.classList.add('is-closing');
    const i = cur;
    const s = st[i];
    medias[i] && (medias[i].style.clipPath = '');
    if (calm() || !cards[i] || s.dead) { finish(); return; }

    // Bring the cell back on screen if the person paged away from where they started.
    const host = originFor(items[i]);
    if (host) {
      const c = host.getBoundingClientRect();
      if (!inView(c)) host.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    }
    const A = poseOf(i);
    const bg0 = parseFloat(layer.style.getPropertyValue('--bg') || '1'), ui0 = parseFloat(layer.style.getPropertyValue('--ui') || '1');
    const O = originPose(i);
    const lift0 = s.lift, fade0 = s.fade;
    let B, opts;
    if (O) {
      hideHost(O.host);
      B = { x: O.x, y: O.y, s: O.s, cx: O.cx, cy: O.cy, r: O.r };
      const along = B.y - A.y;
      opts = {
        velocity: Math.abs(along) > 24 && Math.sign(along) === Math.sign(velocity) ? clamp(velocity / along, 0, 14) : 0,
        vars: t => [lerp(bg0, 0, t), lerp(ui0, 0, clamp(t * 2.5, 0, 1))],
        lift: [lift0, 0], fade: [fade0, 1],
      };
    } else {
      // No cell to return to: drift away downward instead.
      B = { x: A.x, y: A.y + H * 0.5, s: A.s * 0.8, cx: 0, cy: 0, r: RADIUS };
      opts = {
        velocity: clamp(velocity / (H * 0.5), 0, 14),
        vars: t => [lerp(bg0, 0, t), lerp(ui0, 0, clamp(t * 2.5, 0, 1))],
        lift: [lift0, 0], fade: [fade0, 0],
      };
    }
    layer.classList.add('is-flying');
    fly(i, A, B, opts).then(finish);
  }

  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (closed || layer.classList.contains('is-flying')) return;
    else if (e.key === 'ArrowRight') { e.preventDefault(); goto(cur + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); goto(cur - 1); }
  };

  const onResize = () => {
    measure();
    st.forEach((_, j) => fit(j));
    setPos(pos);
  };

  /* ── zoom (double tap) ──────────────────────────────────────────────── */
  const panLimit = (i, z) => ({
    x: Math.max(0, (st[i].cw * z - W) / 2),
    y: Math.max(0, (st[i].ch * z - H) / 2),
  });

  const zoomAt = (clientX, clientY) => {
    const i = cur, s = st[i];
    if (items[i].kind === 'video' || s.dead || !s.cw) return;
    const A = poseOf(i);
    let B;
    if (s.s > 1.01) {
      B = { x: 0, y: 0, s: 1, cx: 0, cy: 0, r: RADIUS };
      layer.classList.remove('is-zoomed');
    } else {
      const L = layoutBox(i), lim = panLimit(i, ZOOM);
      B = {
        x: clamp(-(clientX - L.cx) * (ZOOM - 1), -lim.x, lim.x),
        y: clamp(-(clientY - L.cy) * (ZOOM - 1), -lim.y, lim.y),
        s: ZOOM, cx: 0, cy: 0, r: RADIUS,
      };
      layer.classList.add('is-zoomed');
    }
    const bgNow = parseFloat(layer.style.getPropertyValue('--bg') || '1');
    fly(i, A, B, { cfg: SPRINGS.settle, vars: () => [bgNow, 1] }).then(ok => { if (ok) endFlight(i); });
  };

  /* ── touch / pointer gestures ───────────────────────────────────────── */
  const onDown = e => {
    if (closed || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (layer.classList.contains('is-flying')) return;
    if (e.target.closest('.pip-open')) return;
    const vEl = e.target.closest('video');
    // Leave a video's own scrub bar and buttons alone.
    if (vEl && e.clientY > vEl.getBoundingClientRect().bottom - 64) return;
    const grabbed = !!posAnim && Math.abs(pos - Math.round(pos)) > 0.002;
    posAnim?.stop(); posAnim = null;
    swallowClick = grabbed; // catching a moving strip is not a tap
    g = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, mode: null, startPos: pos, startIdx: cur,
      samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }],
      base: { x: st[cur].x, y: st[cur].y }, target: e.target,
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  };

  const onMove = e => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    g.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (g.samples.length > 12) g.samples.shift();

    if (!g.mode) {
      if (Math.hypot(dx, dy) < 7) return;
      const zoomed = st[cur].s > 1.01;
      g.mode = zoomed ? 'pan' : Math.abs(dy) > Math.abs(dx) * 1.15 ? 'dismiss' : 'page';
      if (g.mode === 'dismiss' && Math.abs(pos - Math.round(pos)) > 0.001) setPos(Math.round(pos));
      swallowClick = true;
      layer.classList.add('is-gesture');
      clearTimeout(tapT); lastTap = null;
      try { track.setPointerCapture(g.id); } catch { /* pointer already gone */ }
    }

    if (g.mode === 'page') {
      const raw = g.startPos - dx / W;
      const over = raw < 0 ? -raw : raw > n - 1 ? raw - (n - 1) : 0;
      setPos(over ? (raw < 0 ? -rubber(over) : n - 1 + rubber(over)) : raw);
      const idx = clamp(Math.round(pos), 0, n - 1);
      if (idx !== cur) setIndex(idx);
    } else if (g.mode === 'dismiss') {
      const s = st[cur];
      const up = dy < 0;
      s.x = dx * 0.85;
      s.y = up ? -rubber(-dy / H) * H * 0.5 : dy;
      const p = clamp(dy / (H * 0.5), 0, 1);
      s.s = 1 - 0.3 * p;
      s.lift = 1 - 0.5 * p;
      paint(cur);
      setVars(1 - p * 0.92, 1 - clamp(p * 3, 0, 1));
    } else {
      const s = st[cur], lim = panLimit(cur, s.s);
      s.x = clamp(g.base.x + dx, -lim.x, lim.x);
      s.y = clamp(g.base.y + dy, -lim.y, lim.y);
      paint(cur);
    }
  };

  const onUp = e => {
    if (!g || e.pointerId !== g.id) return;
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onUp);
    const gest = g; g = null;
    try { track.releasePointerCapture(gest.id); } catch { /* not captured */ }
    layer.classList.remove('is-gesture');
    // Speed comes from the moves before the lift; a finger that rested (>90ms)
    // before letting go is not throwing anything.
    const lastMove = gest.samples[gest.samples.length - 1];
    const v = e.timeStamp - lastMove.t > 90 ? { x: 0, y: 0 } : fingerVelocity(gest.samples);

    if (!gest.mode) { // a tap
      // Catching the strip mid-glide and letting go: it carries on to the nearest page.
      if (Math.abs(pos - Math.round(pos)) > 0.002) {
        const to = clamp(Math.round(pos), 0, n - 1);
        setIndex(to); glideTo(to);
        return;
      }
      if (e.type === 'pointercancel') return;
      const now = e.timeStamp;
      if (lastTap && now - lastTap.t < 260 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 32 && gest.target.closest?.('.mgv-card')) {
        clearTimeout(tapT); lastTap = null;
        swallowClick = true; // the click that follows this tap must not toggle the chrome
        zoomAt(e.clientX, e.clientY);
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
      return;
    }

    if (gest.mode === 'page') {
      // Aim where the flick would coast to, so a quick flick lands further
      // than a slow drag of the same length, and a long drag still can't
      // skip more than a few pages.
      const vp = clamp(-v.x / W, -4, 4);   // pages per second
      let target = Math.round(pos + vp * 0.3);
      if (Math.abs(vp) > 0.55 && target === gest.startIdx) target += Math.sign(vp);
      target = clamp(target, Math.max(0, gest.startIdx - 4), Math.min(n - 1, gest.startIdx + 4));
      setIndex(target);
      glideTo(target, vp);
    } else if (gest.mode === 'dismiss') {
      const s = st[cur], dy = e.clientY - gest.y0;
      if (e.type !== 'pointercancel' && (dy > 130 || (v.y > 700 && dy > 24))) { close(v.y); return; }
      // Not far enough: let go and it springs home with the speed it had.
      const A = poseOf(cur), i = cur;
      const bg0 = parseFloat(layer.style.getPropertyValue('--bg') || '1'), ui0 = parseFloat(layer.style.getPropertyValue('--ui') || '1');
      const lift0 = s.lift;
      layer.classList.add('is-flying');
      fly(i, A, { x: 0, y: 0, s: 1, cx: 0, cy: 0, r: RADIUS }, {
        cfg: SPRINGS.settle,
        velocity: Math.abs(A.y) > 8 ? clamp(-v.y / A.y, -14, 14) : 0,
        vars: t => [lerp(bg0, 1, t), lerp(ui0, 1, t)],
        lift: [lift0, 1],
      }).then(ok => { if (ok) endFlight(i); });
    } else {
      st[cur].x = clamp(st[cur].x, -panLimit(cur, st[cur].s).x, panLimit(cur, st[cur].s).x);
    }
  };

  /* A drag ends in a click on whatever is under the finger; that is not a tap. */
  track.addEventListener('click', e => {
    if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); return; }
    if (e.target.closest('video, .mgv-err, .pip-open')) return;
    // Wait out a possible second tap (double-tap zoom) before acting on this one.
    clearTimeout(tapT);
    if (minimal) {
      const x = e.clientX, y = e.clientY;
      tapT = setTimeout(() => { if (st[cur].s > 1.01) zoomAt(x, y); else close(); }, 270);
      return;
    }
    tapT = setTimeout(() => layer.classList.toggle('chrome-off'), items[cur]?.kind === 'video' ? 0 : 270);
  }, true);
  track.addEventListener('pointerdown', onDown);

  /* ── build ──────────────────────────────────────────────────────────── */
  items.forEach((r, i) => {
    const vid = r.kind === 'video';
    const media = h('div', { class: 'mgv-media' });
    const card = h('div', { class: 'mgv-card' }, media);
    const page = h('div', { class: 'mgv-page' + (vid ? ' is-video' : '') }, card);
    let resolve; const wait = new Promise(res => { resolve = res; });
    arWait.push({ resolve, wait });
    st.push({ x: 0, y: 0, s: 1, lift: 1, fade: 1, ar: 0, known: false, cw: 0, ch: 0, dead: false });
    pages.push(page); cards.push(card); medias.push(media);
    track.append(page);

    const t = h('button', {
      class: 'mgv-thumb' + (vid ? ' is-video' : ''), type: 'button', role: 'option',
      'aria-label': `${vid ? 'Video' : 'Photo'} ${i + 1} of ${n}`, onclick: () => goto(i),
    });
    if (!minimal) { fillThumb(t, r, getThumb); thumbs.push(t); strip.append(t); }
  });

  layer.append(
    track,
    minimal ? null : h('div', { class: 'mgv-ui' },
      h('div', { class: 'mgv-bar' },
        h('button', { class: 'mgv-btn', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, iconEl('back', 22)),
        h('div', { class: 'mgv-who' }, nameEl, whenEl),
        h('button', {
          class: 'mgv-btn', type: 'button', title: 'Show in chat', 'aria-label': 'Show in chat',
          onclick: () => { const r = items[cur]; close(); onShowInChat(r); },
        }, iconEl('chat', 20)),
        dl),
      h('div', { class: 'mgv-foot' }, capEl, n > 1 ? strip : null)));

  setVars(0, 0);
  document.body.append(layer);
  pushLayer('viewer', () => close());
  addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);
  measure();
  setPos(pos);
  setIndex(Math.round(pos));

  // Open: wait a beat for the picture's proportions (normally a frame, since
  // the grid already has it), then grow it out of its cell.
  (async () => {
    const i = cur;
    await Promise.race([arWait[i].wait, new Promise(res => setTimeout(res, 450))]);
    if (closed) return;
    if (!st[i].ar) { st[i].ar = items[i].kind === 'video' ? 16 / 9 : 1; fit(i); pages[i].classList.add('is-sized'); } // refined when the real size arrives
    track.focus({ preventScroll: true });
    const O = calm() ? null : originPose(i);
    if (calm()) {
      setVars(1, 1); endFlight(i);
      return;
    }
    if (!O) {
      // No cell to grow from (opened from somewhere else): rise out of the dark.
      const B = { x: 0, y: 0, s: 1, cx: 0, cy: 0, r: RADIUS };
      const run = fly(i, { x: 0, y: H * 0.06, s: 0.9, cx: 0, cy: 0, r: RADIUS }, B,
        { vars: t => [t, clamp((t - 0.3) / 0.7, 0, 1)], lift: [0, 1], fade: [0, 1] });
      run.then(ok => { if (ok) endFlight(i); });
      return;
    }
    hideHost(O.host);
    const B = { x: 0, y: 0, s: 1, cx: 0, cy: 0, r: RADIUS };
    fly(i, { x: O.x, y: O.y, s: O.s, cx: O.cx, cy: O.cy, r: O.r }, B, {
      vars: t => [t, clamp((t - 0.35) / 0.65, 0, 1)], lift: [0, 1],
    }).then(ok => { if (ok) { endFlight(i); showHosts(); } });
  })();

  return { close: () => close(), goto, layer };
}
