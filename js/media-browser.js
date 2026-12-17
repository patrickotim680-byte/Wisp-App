/* Media screen: Cancel / title / search, a five-way segmented control, then
   sections (Recents, Photos, Videos, Music & Voice Notes, Files) with
   horizontal thumbnail rows and rounded list cards.

   Drop-in replacement for buildGallery(): same arguments, same return value.
   panels.js imports it under that name. The full-screen viewer and the lazy
   thumbnail loader still come from gallery.js.

   Sizes are in "u", one pixel of an 852px-wide artboard, so proportions hold at
   any panel width. */
import { h, clear, bytes, dur, popMenu, toast, longPress, confirmBox } from './util.js';
import { pushLayer, popLayer } from './nav.js';
import { fillThumb, openMediaViewer, groupByMonth, isVisual } from './gallery.js';
import { audio, playTrack, isCurrent, watch } from './player.js';
import { MOTION, ensureMotion, animate, enter, stagger, swapText, expand, collapse, reduced, whenAttached } from './motion.js';

const ICONS = {
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="M21 16l-5-5L6 20"/>',
  video: '<path fill="currentColor" stroke="none" d="M3 7.5A2.5 2.5 0 0 1 5.5 5h8A2.5 2.5 0 0 1 16 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 3 16.5zM17.5 10.2 21 8v8l-3.5-2.2z"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  clip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5 16 16"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  play: '<path fill="currentColor" stroke="none" d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  dots: '<circle cx="12" cy="5" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.7" fill="currentColor" stroke="none"/>',
  note: '<path d="M9 18V5l11-2v13" stroke-width="2.2"/><circle cx="6.5" cy="18" r="2.8" fill="currentColor"/><circle cx="17.5" cy="16" r="2.8" fill="currentColor"/>',
};
const ico = (name, cls = 'md-ico') => h('span', {
  class: cls, 'aria-hidden': 'true',
  html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`,
});

const U = n => `calc(var(--u)*${n})`;
const CSS = `
.side:has(> .md){padding:0;background:#fff}
[data-theme="dark"] .side:has(> .md){background:#000}
@media (max-width:899px){.side:has(> .md){position:fixed;inset:0;z-index:30;overflow-y:auto;border:0}}
.md{--md-bg:#fff;--md-top:#f0f0f0;--md-ink:#111;--md-sub:#6b6b6b;--md-line:#ebebeb;--md-fill:#ececec;--md-blue:#1565f5;--md-tab:#5c5c5c;
  container-type:inline-size;min-height:100%;color:var(--md-ink);
  background:linear-gradient(180deg,var(--md-top),var(--md-bg) 320px);
  font-family:var(--r-font,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif);-webkit-tap-highlight-color:transparent}
[data-theme="dark"] .md{--md-bg:#000;--md-top:#121212;--md-ink:#f5f5f5;--md-sub:#a3a3a3;--md-line:#2a2a2a;--md-fill:#1c1c1c;--md-blue:#7c9cff;--md-tab:#b3b3b3}
:where(.md) button{font:inherit;color:inherit;border:0;background:none;padding:0;margin:0;cursor:pointer}
.md-page{--u:calc(min(100cqw,520px)/852);box-sizing:border-box;width:100%;max-width:520px;margin:0 auto;
  padding:calc(env(safe-area-inset-top,0px) + ${U(40)}) ${U(36)} calc(env(safe-area-inset-bottom,0px) + ${U(90)})}

.md-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:max(44px,${U(68)})}
.md-cancel{justify-self:start;color:var(--md-blue);font-size:max(16px,${U(33)});font-weight:500}
.md-title{margin:0;font-size:max(18px,${U(36)});font-weight:700;text-align:center}
.md-search-btn{justify-self:end;display:grid;place-items:center;width:max(38px,${U(68)});height:max(38px,${U(68)});
  border-radius:50%;background:var(--md-fill);box-shadow:0 ${U(4)} ${U(14)} -${U(6)} rgb(0 0 0/.25)}
.md-search-btn .md-ico{width:max(18px,${U(34)});height:max(18px,${U(34)})}
.md-search-btn.is-on{background:var(--md-blue);color:#fff}
.md-searchrow{overflow:hidden}
.md-searchin{padding-top:${U(20)}}
.md-input{width:100%;box-sizing:border-box;height:max(40px,${U(72)});padding:0 ${U(28)};border:1.5px solid var(--md-line);
  border-radius:99px;background:var(--md-bg);color:inherit;font:inherit;font-size:16px;outline:none}
.md-input:focus{border-color:var(--md-blue)}

.md-seg{position:relative;display:flex;margin-top:${U(22)};height:max(40px,${U(72)});border-radius:99px;background:var(--md-fill);
  overflow-x:auto;scrollbar-width:none;box-shadow:inset 0 0 0 1px rgb(0 0 0/.04)}
.md-seg::-webkit-scrollbar{display:none}
.md-tab{position:relative;z-index:1;flex:1 1 auto;white-space:nowrap;padding:0 ${U(18)};border-radius:99px;font-size:max(12.5px,${U(28)});font-weight:500;color:var(--md-tab);
  transition:color var(--mo-fast) var(--mo-ease)}
.md-tab.is-on{color:var(--md-ink);font-weight:600}
.md-ind{position:absolute;top:0;bottom:0;left:0;width:0;border-radius:99px;background:var(--md-bg);pointer-events:none;
  box-shadow:0 ${U(3)} ${U(12)} rgb(0 0 0/.16);will-change:transform;
  transition:transform var(--mo-screen) var(--mo-ease),width var(--mo-screen) var(--mo-ease)}

.md-body{margin-top:${U(72)}}
.md-sec + .md-sec{margin-top:${U(50)}}
.md-sh{display:flex;align-items:center;gap:${U(22)};min-height:${U(50)};margin-bottom:${U(18)}}
.md-sh h3{margin:0;font-size:max(16px,${U(31)});font-weight:600}
.md-sic{width:max(22px,${U(50)});height:max(22px,${U(50)});flex:none;color:#1c2146}
[data-theme="dark"] .md-sic{color:var(--md-ink)}
.md-all{margin-left:auto;display:flex;align-items:center;gap:${U(4)};color:var(--md-blue);font-size:max(14px,${U(27)});font-weight:500}
.md-chev{display:grid;width:max(14px,${U(26)});height:max(14px,${U(26)})}
.md-chev svg{stroke-width:3}

.md-row{display:flex;gap:${U(14)};overflow-x:auto;scroll-snap-type:x proximity;scrollbar-width:none;
  margin:-${U(12)} -${U(36)} -${U(18)};padding:${U(12)} ${U(36)} ${U(18)}}
.md-row::-webkit-scrollbar{display:none}
.md-cell{position:relative;flex:none;width:${U(196)};aspect-ratio:196/177;border-radius:${U(28)};overflow:hidden;
  background:#e6e6e6;scroll-snap-align:start;cursor:pointer;box-shadow:0 ${U(8)} ${U(22)} -${U(10)} rgb(0 0 0/.35)}
[data-theme="dark"] .md-cell{background:#1c1c1c}
.md-cell > :is(img,video){position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.md-badge{position:absolute;left:${U(14)};bottom:${U(14)};display:flex;align-items:center;gap:${U(8)};
  padding:${U(7)} ${U(16)} ${U(7)} ${U(14)};border-radius:99px;background:rgb(0 0 0/.55);color:#fff;
  font-size:max(10px,${U(25)});font-weight:500;font-variant-numeric:tabular-nums}
.md-badge .md-ico{width:max(9px,${U(20)});height:max(9px,${U(20)})}
.md-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:${U(12)}}
.md-grid .md-cell{width:auto;aspect-ratio:1}
.md-month-title{margin:${U(36)} 0 ${U(14)};font-size:max(14px,${U(29)});font-weight:600;color:var(--md-sub)}
.md-month:first-child .md-month-title{margin-top:0}

.md-pick{position:absolute;top:${U(13)};right:${U(14)};display:grid;place-items:center;box-sizing:border-box;
  width:max(18px,${U(36)});height:max(18px,${U(36)});border-radius:50%;color:#fff;
  border:2.5px solid rgb(255 255 255/.92)!important;background:rgb(255 255 255/.14)!important}
.md-pick::before{content:"";position:absolute;inset:-10px}
.md-pick svg{width:68%;height:68%;opacity:0;stroke-width:3.2;transform:scale(.5);
  transition:opacity var(--mo-fast) var(--mo-ease),transform var(--mo-base) var(--mo-ease-out)}
.md-pick{transition:background-color var(--mo-fast) var(--mo-ease),border-color var(--mo-fast) var(--mo-ease),transform var(--mo-fast) var(--mo-ease)}
.md-pick:active{transform:scale(.88)}
.md-pick.is-on{background:var(--md-blue)!important;border-color:#fff!important}
.md-pick.is-on svg{opacity:1;transform:none}
.md-pick.is-list{position:relative;top:auto;right:auto;flex:none;width:max(26px,${U(56)});height:max(26px,${U(56)});
  border-color:var(--md-line)!important;background:var(--md-fill)!important;box-shadow:0 ${U(3)} ${U(10)} rgb(0 0 0/.12)}
.md-pick.is-list.is-on{border-color:var(--md-blue)!important}

.md-cards{display:grid;gap:${U(22)}}
.md-card{display:flex;align-items:center;gap:${U(40)};box-sizing:border-box;min-height:max(60px,${U(117)});
  padding:${U(14)} ${U(26)} ${U(14)} ${U(36)};border:1.5px solid var(--md-line);border-radius:max(18px,${U(40)});
  background:var(--md-bg);box-shadow:0 ${U(10)} ${U(30)} -${U(18)} rgb(0 0 0/.35);cursor:pointer}
.md-tile{flex:none;display:grid;place-items:center;width:max(40px,${U(88)});height:max(40px,${U(88)})}
.md-tile.is-audio{border-radius:${U(22)};background:linear-gradient(145deg,#a070ff,#6a46e5);color:#fff}
.md-tile.is-audio .md-ico{width:58%;height:58%}
.md-doc{position:relative;display:grid;place-items:end center;width:max(30px,${U(68)});height:max(38px,${U(86)});box-sizing:border-box;
  padding-bottom:${U(12)};border-radius:${U(10)};color:#fff;font-size:max(9px,${U(24)});font-weight:800;letter-spacing:.02em;
  clip-path:polygon(0 0,68% 0,100% 22%,100% 100%,0 100%);background:var(--tone,#7c819b)}
.md-doc::after{content:"";position:absolute;top:0;right:0;width:32%;height:22%;background:rgb(255 255 255/.4);
  clip-path:polygon(0 0,0 100%,100% 100%)}
.md-doc[data-tone="red"]{--tone:linear-gradient(160deg,#f2403a,#d4211b)}
.md-doc[data-tone="blue"]{--tone:linear-gradient(160deg,#4d8dff,#2a62e0)}
.md-doc[data-tone="green"]{--tone:linear-gradient(160deg,#2fc06c,#188f4a)}
.md-doc[data-tone="orange"]{--tone:linear-gradient(160deg,#ff9a3c,#e66d10)}
.md-doc[data-tone="amber"]{--tone:linear-gradient(160deg,#f3bd2b,#d9980b)}
.md-doc[data-tone="gray"]{--tone:linear-gradient(160deg,#8d92ab,#686d86)}
.md-text{flex:1;min-width:0}
.md-text b{display:block;font-size:max(15px,${U(30)});font-weight:500;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.md-text small{display:block;margin-top:${U(4)};font-size:max(12px,${U(23)});color:var(--md-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.md-play{flex:none;display:grid;place-items:center;width:max(34px,${U(62)});height:max(34px,${U(62)});border-radius:50%;
  background:var(--md-bg)!important;color:var(--md-ink);box-shadow:0 ${U(4)} ${U(14)} rgb(0 0 0/.22),inset 0 0 0 1px var(--md-line)}
.md-play{position:relative}
.md-play .md-ico{position:absolute;inset:0;margin:auto;display:grid;width:46%;height:46%;
  transition:opacity var(--mo-fast) var(--mo-ease),transform var(--mo-base) var(--mo-ease)}
.md-play .md-ico svg{width:100%;height:100%}
.md-play .is-pause,.md-play.is-on .is-play{opacity:0;transform:scale(.6)}
.md-play.is-on .is-pause{opacity:1;transform:none}
.md-more{flex:none;display:grid;place-items:center;width:max(26px,${U(44)});height:max(34px,${U(62)});color:#2a2e4d;margin-right:-${U(6)}}
[data-theme="dark"] .md-more{color:var(--md-ink)}
.md-more .md-ico{width:max(16px,${U(34)});height:max(16px,${U(34)})}

.md-empty{display:grid;justify-items:center;gap:${U(10)};padding:${U(120)} ${U(40)};text-align:center;color:var(--md-sub)}
.md-empty b{color:var(--md-ink);font-size:max(16px,${U(32)})}
.md-empty p{margin:0;font-size:max(13px,${U(26)})}

/* circles and actions exist only while selecting */
.md:not(.is-selecting) .md-pick{display:none}
.md-cell,.md-card{user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.md-cell > img{pointer-events:none}
.md-selbar{position:sticky;bottom:0;z-index:3;display:flex;justify-content:space-around;background:var(--md-bg);
  border-top:1px solid var(--md-line);padding:10px 16px calc(env(safe-area-inset-bottom,0px) + 10px)}
.md-selbar[hidden]{display:none}
.md-selbar button{padding:10px 16px;color:var(--md-blue);font-weight:600;font-size:16px}
.md-selbar button.is-danger{color:#ff453a}

/* ── motion ── */
.md-cancel,.md-all,.md-more,.md-search-btn,.md-play,.md-tab{
  transition-property:transform,opacity,background-color,color,box-shadow;transition-duration:var(--mo-fast);transition-timing-function:var(--mo-ease)}
.md-cancel:active,.md-all:active{opacity:.5}
.md-search-btn:active,.md-more:active,.md-play:active{transform:scale(.92)}
.md-tab:active{opacity:.6}
.md-card{transition:transform var(--mo-fast) var(--mo-ease),background-color var(--mo-fast) var(--mo-ease)}
/* touch lifts a thumbnail off the page; letting go drops it back on a small spring */
.md-cell{transition:transform .55s var(--mo-spring),box-shadow .55s var(--mo-spring),background-color var(--mo-fast) var(--mo-ease)}
.md-cell:active:not(:has(.md-pick:active)){transform:translate3d(0,-2px,0) scale(1.05);z-index:2;
  box-shadow:0 ${U(22)} ${U(34)} -${U(12)} rgb(0 0 0/.5),0 ${U(6)} ${U(12)} -${U(4)} rgb(0 0 0/.3);
  transition-duration:.26s;transition-timing-function:var(--mo-ease)}
/* press-in waits a beat so starting a scroll on a thumbnail doesn't flash it */
.md-cell:active,.md-card:active{transition-delay:90ms}
.md-card:active:not(:has(button:active)){transform:scale(.985)}
/* a picture blurs into focus as it arrives (the filter is dropped once it has) */
.md-cell > :is(img,video){opacity:0;filter:blur(8px);transform:scale(1.05);
  transition:opacity .35s var(--mo-ease),filter .5s var(--mo-ease),transform .6s var(--mo-ease)}
.md-cell.is-ready > :is(img,video){opacity:1;filter:none;transform:none}
@media (prefers-reduced-motion:reduce){.md-cell,.md-cell > :is(img,video){transition:none}
  .md-cell > :is(img,video){filter:none;transform:none}.md-cell:active:not(:has(.md-pick:active)){transform:none}}
html[data-motion="reduce"] .md-cell,html[data-motion="reduce"] .md-cell > :is(img,video){transition:none;filter:none}
html[data-motion="reduce"] .md-cell > :is(img,video){transform:none}
html[data-motion="reduce"] .md-cell:active:not(:has(.md-pick:active)){transform:none}
.md-input{transition:border-color var(--mo-fast) var(--mo-ease)}
`;
function ensureStyle() {
  ensureMotion();
  if (document.getElementById('md-css')) return;
  const s = document.createElement('style');
  s.id = 'md-css';
  s.textContent = CSS;
  document.head.append(s);
}

/* ── helpers ────────────────────────────────────────────────────────── */
const isAudio = r => r.kind === 'voice' || r.kind === 'audio';
const newest = (a, b) => new Date(b.created_at) - new Date(a.created_at);
const fmtShort = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fmtShortYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function when(iso) {
  const d = new Date(iso), now = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return (d.getFullYear() === now.getFullYear() ? fmtShort : fmtShortYear).format(d);
}

function tone(a) {
  const ext = (a.name?.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return 'red';
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'pages'].includes(ext)) return 'blue';
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return 'green';
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return 'orange';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'amber';
  return 'gray';
}

const TABS = [['all', 'All'], ['photos', 'Photos'], ['video', 'Video'], ['audio', 'Music & Voice'], ['files', 'Files']];
const PREVIEW = 12;

/**
 * Same contract as buildGallery() in gallery.js.
 * @param {object} o
 * @param {Array}  o.rows
 * @param {(id:string)=>string} o.nameOf
 * @param {(row)=>Promise<string|null>} o.getThumb
 * @param {(row)=>Promise<string|null>} o.getFull
 * @param {()=>void} o.onBack
 * @param {(row)=>void} o.onShowInChat
 * @param {(row)=>void} o.onOpenFile
 */
export function buildMediaBrowser({ rows, nameOf, getThumb, getFull, onBack, onShowInChat, onOpenFile, onDelete }) {
  ensureStyle();
  let all = rows.filter(r => r.attachment).sort(newest);
  let view = 'all', query = '', searching = false;
  const picked = new Set();

  const thumbMemo = new Map();
  const getThumbOnce = r => {
    if (!thumbMemo.has(r.id)) thumbMemo.set(r.id, Promise.resolve().then(() => getThumb(r)).catch(() => null));
    return thumbMemo.get(r.id);
  };
  const openViewer = (list, r) => openMediaViewer({
    items: list, index: Math.max(0, list.indexOf(r)), nameOf, getFull, getThumb: getThumbOnce, onShowInChat,
  });

  /* selection ------------------------------------------------------- */
  const titleEl = h('h3', { class: 'md-title' }, 'Media');
  const refreshSel = () => {
    root.querySelectorAll('.md-pick').forEach(b => { b.hidden = !picked.size; b.classList.toggle('is-on', picked.has(b.dataset.id)); });
    root.classList.toggle('is-selecting', picked.size > 0);
    selBar.hidden = !picked.size;
    swapText(titleEl, picked.size ? `${picked.size} selected` : 'Media');
  };
  const pick = (r, list) => {
    const b = h('button', {
      class: 'md-pick' + (list ? ' is-list' : ''), type: 'button', hidden: true, 'aria-label': 'Select', dataset: { id: r.id },
      onclick: e => { e.stopPropagation(); picked.has(r.id) ? picked.delete(r.id) : picked.add(r.id); refreshSel(); },
    }, ico('check', 'md-tick'));
    return b;
  };

  /* Long press starts selecting; after that a plain tap toggles. */
  const selectable = (el, r, onTap) => {
    let openedAt = 0;
    const hold = at => {
      if (Date.now() - openedAt < 800) return; // touch timer and contextmenu both fire
      openedAt = Date.now();
      if (picked.size) { picked.add(r.id); refreshSel(); } else itemMenu(r, at);
    };
    longPress(el, hold);
    el.addEventListener('pointerdown', () => delete el.dataset.pressed);
    el.addEventListener('contextmenu', e => { e.preventDefault(); el.dataset.pressed = '1'; hold({ x: e.clientX, y: e.clientY }); });
    el.addEventListener('click', () => {
      if (el.dataset.pressed) { delete el.dataset.pressed; return; }
      if (!picked.size) return onTap();
      picked.has(r.id) ? picked.delete(r.id) : picked.add(r.id);
      refreshSel();
    });
  };
  const chosen = () => all.filter(r => picked.has(r.id));
  const toFile = async r => {
    const res = await fetch(await getFull(r));
    if (!res.ok) throw new Error('That file is not available.');
    const blob = await res.blob();
    const type = blob.type.split(';')[0] || r.attachment.mime || 'application/octet-stream';
    const known = { 'audio/webm': 'weba', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'image/jpeg': 'jpg', 'video/quicktime': 'mov' };
    const ext = known[type] || type.split('/')[1] || 'bin';
    let name = r.attachment.name || `stay-${String(r.id).slice(0, 8)}`;
    if (type.startsWith('audio/') || !/\.\w{2,5}$/.test(name)) name = `${name.replace(/\.\w{2,5}$/, '')}.${ext}`;
    return new File([blob], name, { type });
  };
  const download = file => {
    const a = h('a', { href: URL.createObjectURL(file), download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const share = async (files, retried) => {
    const fallback = () => { files.forEach(download); toast('This browser can\u2019t share this type, so it was saved to Downloads.'); };
    if (!navigator.canShare?.({ files })) return fallback();
    try { await navigator.share({ files }); }
    catch (e) {
      if (e.name === 'AbortError') return;
      // A slow download can outlast the tap: ask once for a fresh one.
      if (e.name === 'NotAllowedError' && !retried && await confirmBox('Ready to share', 'Your file is loaded.', 'Share')) return share(files, true);
      fallback();
    }
  };
  /* Runs an action on the files, clearing the selection afterwards. */
  const withFiles = async (loading, action) => {
    try { await action(await loading); } catch (e) { toast(e?.message || 'That did not work.', true); }
    picked.clear(); refreshSel();
  };
  const load = list => { const p = Promise.all(list.map(toFile)); p.catch(() => {}); return p; };
  const save = list => withFiles(load(list), files => { files.forEach(download); toast('Saved to your Downloads'); });
  const forward = async list => (await import('./thread.js')).forwardPicker(list.map(r => r.id));

  const itemMenu = (r, at) => {
    const loading = load([r]); // start now so Share and Save respond at once
    popMenu([
      { label: 'Share', icon: 'send', onclick: () => withFiles(loading, share) },
      { label: 'Forward', icon: 'fwd', onclick: () => forward([r]) },
      { label: 'Save to phone', icon: 'download', onclick: () => withFiles(loading, f => { f.forEach(download); toast('Saved to your Downloads'); }) },
      window.showSaveFilePicker && { label: 'Save to folder\u2026', icon: 'file', onclick: async () => {
        try {
          const target = await window.showSaveFilePicker({ suggestedName: r.attachment.name || 'stay-file' });
          const out = await target.createWritable();
          await out.write((await loading)[0]); await out.close(); toast('Saved');
        } catch (e) { if (e.name !== 'AbortError') toast('Could not save there.', true); }
      } },
      { label: 'Show in chat', icon: 'chat', onclick: () => onShowInChat(r) },
      { label: 'Select', icon: 'check', onclick: () => { picked.add(r.id); refreshSel(); } },
      { label: 'Delete', icon: 'trash', danger: true, onclick: () => remove([r]) },
    ], { ...at, title: r.attachment?.name || 'Media' });
  };
  const remove = async list => {
    if (!await confirmBox(`Delete ${list.length} item(s)?`, 'Removes these messages for you only.', 'Delete')) return;
    try {
      for (const r of list) { await onDelete(r); all = all.filter(x => x !== r); picked.delete(r.id); }
    } catch (e) { toast(e?.message || 'Could not delete.', true); }
    draw();
  };
  const selBar = h('div', { class: 'md-selbar', hidden: true },
    h('button', { type: 'button', onclick: () => withFiles(load(chosen()), share) }, 'Share'),
    h('button', { type: 'button', onclick: () => forward(chosen()) }, 'Forward'),
    h('button', { type: 'button', onclick: () => save(chosen()) }, 'Save'),
    h('button', { type: 'button', class: 'is-danger', onclick: () => remove(chosen()) }, 'Delete'));

  /* audio ----------------------------------------------------------- */
  const syncPlay = () => root.querySelectorAll('.md-play').forEach(b =>
    b.classList.toggle('is-on', isCurrent(b.dataset.id) && !audio.paused));
  const togglePlay = r => playTrack(String(r.id), r.kind === 'voice' ? `Voice message \u00b7 ${nameOf(r.sender_id)}` : (r.attachment?.name || 'Audio'), () => getFull(r))
    .catch(() => toast('That file could not be played.', true));

  /* pieces ---------------------------------------------------------- */
  const cell = (r, list) => {
    const vid = r.kind === 'video', a = r.attachment || {};
    const c = h('div', {
      class: 'md-cell' + (vid ? ' is-video' : ''), role: 'button', tabindex: '0',
      'aria-label': vid ? 'Video' : 'Photo',
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(list, r); } },
    });
    fillThumb(c, r, getThumbOnce);
    if (vid) c.append(h('span', { class: 'md-badge' }, ico('play'), a.duration ? h('span', {}, dur(a.duration)) : null));
    c.append(pick(r, false));
    selectable(c, r, () => openViewer(list, r));
    return c;
  };

  const more = r => h('button', {
    class: 'md-more', type: 'button', 'aria-label': 'More',
    onclick: e => {
      e.stopPropagation();
      popMenu([
        { label: 'Show in chat', icon: 'chat', onclick: () => onShowInChat(r) },
        { label: 'Open', icon: 'download', onclick: () => onOpenFile(r) },
      ], { anchor: e.currentTarget, title: r.attachment?.name || 'Media' });
    },
  }, ico('dots'));

  const audioCard = r => {
    const a = r.attachment || {};
    const meta = [a.size ? bytes(a.size) : null, a.duration ? dur(a.duration) : null, when(r.created_at)].filter(Boolean).join(' • ');
    const card = h('div', { class: 'md-card', role: 'button', tabindex: '0' },
      h('span', { class: 'md-tile is-audio' }, ico('note')),
      h('span', { class: 'md-text' }, h('b', {}, r.kind === 'voice' ? 'Voice message' : (a.name || 'Audio')), h('small', {}, meta)),
      h('button', {
        class: 'md-play', type: 'button', 'aria-label': 'Play', dataset: { id: r.id },
        onclick: e => { e.stopPropagation(); togglePlay(r); },
      }, h('span', { class: 'md-ico is-play', html: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${ICONS.play.match(/d="([^"]+)"/)[1]}"/></svg>` }),
        h('span', { class: 'md-ico is-pause', html: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${ICONS.pause.match(/d="([^"]+)"/)[1]}"/></svg>` })),
      pick(r, true),
      more(r));
    selectable(card, r, () => togglePlay(r));
    return card;
  };

  const fileCard = r => {
    const a = r.attachment || {};
    const ext = (a.name?.split('.').pop() || 'file').slice(0, 4).toUpperCase();
    const meta = [a.size ? bytes(a.size) : null, when(r.created_at)].filter(Boolean).join(' • ');
    const card = h('div', { class: 'md-card', role: 'button', tabindex: '0' },
      h('span', { class: 'md-tile' }, h('span', { class: 'md-doc', dataset: { tone: tone(a) } }, ext)),
      h('span', { class: 'md-text' }, h('b', {}, a.name || 'File'), h('small', {}, meta)),
      pick(r, true),
      more(r));
    selectable(card, r, () => onOpenFile(r));
    return card;
  };

  const section = (icon, title, onAll, content) => h('section', { class: 'md-sec' },
    h('div', { class: 'md-sh' }, ico(icon, 'md-sic'), h('h3', {}, title),
      h('button', { class: 'md-all', type: 'button', onclick: onAll }, 'See all', ico('chev', 'md-chev'))),
    content);

  const gridByMonth = list => groupByMonth(list).map(g => h('div', { class: 'md-month' },
    h('h4', { class: 'md-month-title' }, g.label),
    h('div', { class: 'md-grid' }, g.items.map(r => cell(r, list)))));
  const cardsByMonth = (list, make) => groupByMonth(list).map(g => h('div', { class: 'md-month' },
    h('h4', { class: 'md-month-title' }, g.label),
    h('div', { class: 'md-cards' }, g.items.map(make))));

  /* views ----------------------------------------------------------- */
  const body = h('div', { class: 'md-body' });
  const match = r => {
    if (!query) return true;
    const a = r.attachment || {};
    return [a.name, r.body, nameOf(r.sender_id)].some(x => (x || '').toLowerCase().includes(query));
  };

  const draw = (anim = false) => {
    clear(body);
    const pool = all.filter(match);
    const vis = pool.filter(isVisual);
    const photos = vis.filter(r => r.kind === 'image');
    const videos = vis.filter(r => r.kind === 'video');
    const audio = pool.filter(isAudio);
    const files = pool.filter(r => !isVisual(r) && !isAudio(r));
    const go = v => () => setView(v);

    if (view === 'all') {
      if (vis.length) body.append(section('clock', 'Recents', go('recents'),
        h('div', { class: 'md-row' }, vis.slice(0, PREVIEW).map(r => cell(r, vis)))));
      if (photos.length) body.append(section('image', 'Photos', go('photos'),
        h('div', { class: 'md-row' }, photos.slice(0, PREVIEW).map(r => cell(r, photos)))));
      if (videos.length) body.append(section('video', 'Videos', go('video'),
        h('div', { class: 'md-row' }, videos.slice(0, PREVIEW).map(r => cell(r, videos)))));
      if (audio.length) body.append(section('music', 'Music & Voice Notes', go('audio'),
        h('div', { class: 'md-cards' }, audio.slice(0, 3).map(audioCard))));
      if (files.length) body.append(section('clip', 'Files', go('files'),
        h('div', { class: 'md-cards' }, files.slice(0, 3).map(fileCard))));
    } else if (view === 'recents') body.append(...gridByMonth(vis));
    else if (view === 'photos') body.append(...gridByMonth(photos));
    else if (view === 'video') body.append(...gridByMonth(videos));
    else if (view === 'audio') body.append(...cardsByMonth(audio, audioCard));
    else if (view === 'files') body.append(...cardsByMonth(files, fileCard));

    if (!body.childNodes.length) {
      body.append(h('div', { class: 'md-empty' },
        h('b', {}, query ? 'No matches' : 'Nothing here yet'),
        h('p', {}, query ? 'Try a different name or word.' : 'Photos, videos and files shared in this chat will show up here.')));
    }
    refreshSel();
    syncPlay();
    if (anim) stagger(body.children, { y: 8, step: 30, max: 6, duration: MOTION.base });
  };

  /* segmented control: tabs persist, one indicator slides between them */
  const seg = h('div', { class: 'md-seg', role: 'tablist', 'aria-label': 'Filter media' });
  const ind = h('span', { class: 'md-ind', 'aria-hidden': 'true' });
  const tabs = new Map(TABS.map(([k, label]) => [k, h('button', {
    class: 'md-tab', type: 'button', role: 'tab', onclick: () => setView(k),
  }, label)]));
  seg.append(ind, ...tabs.values());

  const placeInd = (animated = true) => {
    const on = tabs.get(view === 'recents' ? 'all' : view);
    if (!on || !on.offsetWidth) return;            // not laid out yet; the observer retries
    if (!animated || reduced()) ind.style.transition = 'none';
    ind.style.width = `${on.offsetWidth}px`;
    ind.style.transform = `translate3d(${on.offsetLeft}px,0,0)`;
    if (!animated || reduced()) { void ind.offsetWidth; ind.style.transition = ''; }
  };
  const paintSeg = (animated = true) => {
    const on = view === 'recents' ? 'all' : view;
    tabs.forEach((b, k) => { b.classList.toggle('is-on', k === on); b.setAttribute('aria-selected', String(k === on)); });
    placeInd(animated);
    const b = tabs.get(on);                          // keep the active tab centred in a scrolling bar
    if (b && seg.scrollWidth > seg.clientWidth) {
      seg.scrollTo({ left: b.offsetLeft - (seg.clientWidth - b.offsetWidth) / 2, behavior: animated && !reduced() ? 'smooth' : 'auto' });
    }
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => placeInd(false)).observe(seg);

  const setView = v => {
    if (v === view) { root.closest?.('.side')?.scrollTo?.({ top: 0 }); return; }
    view = v; paintSeg(); draw(true);
    // Photos / Videos / Files… is one level down from the overview: Back returns to it.
    v === 'all' ? popLayer('side-sub') : pushLayer('side-sub', () => setView('all'));
    root.closest?.('.side')?.scrollTo?.({ top: 0 });
  };

  /* header ---------------------------------------------------------- */
  const input = h('input', {
    class: 'md-input', type: 'search', placeholder: 'Search media', 'aria-label': 'Search media',
    oninput: e => {
      query = e.target.value.trim().toLowerCase(); draw();
      body.getAnimations().forEach(a => a.cancel());
      animate(body, [{ opacity: .55 }, { opacity: 1 }], { duration: MOTION.fast, fill: 'none' });
    },
  });
  const searchRow = h('div', { class: 'md-searchrow', hidden: true }, h('div', { class: 'md-searchin' }, input));
  const searchBtn = h('button', {
    class: 'md-search-btn', type: 'button', 'aria-label': 'Search',
    onclick: () => {
      searching = !searching;
      searchBtn.classList.toggle('is-on', searching);
      if (searching) { expand(searchRow); input.focus({ preventScroll: true }); }
      else {
        collapse(searchRow);
        if (query) { query = ''; input.value = ''; draw(true); }
      }
    },
  }, ico('search'));

  const root = h('div', { class: 'md' }, h('div', { class: 'md-page' },
    h('div', { class: 'md-head' },
      h('button', {
        class: 'md-cancel', type: 'button',
        onclick: () => { if (picked.size) { picked.clear(); refreshSel(); } else onBack(); },
      }, 'Cancel'),
      titleEl, searchBtn),
    searchRow, seg, body), selBar);

  paintSeg(false);
  draw();
  watch(root, syncPlay);
  whenAttached(root, () => {
    enter(root.closest('.side') || root, { x: 18, y: 0, duration: MOTION.screen });
    stagger(root.firstChild.children, { y: 8, step: 24, max: 5, delay: 40, duration: MOTION.base });
  });
  return root;
}
