// DOM + formatting helpers, icons, toasts, modals, context menus.
import { pushLayer, popLayer } from './nav.js';
import { isNetworkError } from './net.js';

export const $  = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(4)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── icons (inline SVG, no icon font, no network) ─────────────────── */
/* P holds single-colour outline glyphs: one string of M-segments, stroked.
   Cheap and uniform, but it cannot express a filled shape, a rounded rect or
   a slash that has to punch through the artwork underneath it — which is
   exactly what the call controls need to look like the platform ones. Those
   live in F below as ready-made SVG children instead. */
const P = {
  chat: 'M9 3h12v9H9z M3 7h13v9H8l-4 4V7z', people: 'M8 11a3 3 0 100-6 3 3 0 000 6zm8 0a3 3 0 100-6 3 3 0 000 6zM2 19c0-3 3-5 6-5s6 2 6 5M14.5 14.2c2.6.3 5.5 2 5.5 4.8',
  call: 'M6 3h3l2 5-2.5 1.5a11 11 0 006 6L16 13l5 2v3a2 2 0 01-2 2A16 16 0 014 6a2 2 0 012-3z',
  video: 'M3 6h11v12H3zM14 10l7-4v12l-7-4z', star: 'M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l4 2', moon: 'M20 14A8 8 0 1110 4a7 7 0 1010 10z',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 .8-2-1.2L14.6 4h-5l-.4 2.6-2 1.2L5 7 3 11l2 1-2 1 2 4 2-.8 2 1.2.4 2.6h5l.4-2.6 2-1.2 2 .8 2-4z',
  plus: 'M12 5v14M5 12h14', 'group-add': 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 19c0-3 3-5 6-5s6 2 6 5M18 8v6M15 11h6',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5', spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v6M12 7.5v.5', back: 'M15 5l-7 7 7 7',
  clip: 'M8 12l6-6a3 3 0 014 4l-8 8a5 5 0 01-7-7l8-8', smile: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 10v.5M15 10v.5M8.5 14a5 5 0 007 0',
  mic: 'M12 15a3 3 0 003-3V6a3 3 0 00-6 0v6a3 3 0 003 3zM6 12a6 6 0 0012 0M12 18v3',
  send: 'M21 3L3 10.500l7.500 3 3 7.500z M10.500 13.500L21 3',
  screen: 'M3 5h18v11H3zM9 20h6', reply: 'M9 7L4 12l5 5M4 12h9a5 5 0 015 5v2',
  trash: 'M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13',
  /* a real push-pin: flat cap, tapered body, wide collar, needle. The old
     path was a bare triangle on a stick, which read as a down-arrow. */
  pin: 'M12 16.5V22 M9 3.5h6 M9.6 3.5v6.3c0 .7-.4 1.3-1 1.6l-1.6.8A2 2 0 005.9 14v.9a.6.6 0 00.6.6h11a.6.6 0 00.6-.6V14a2 2 0 00-1.1-1.8l-1.6-.8c-.6-.3-1-.9-1-1.6V3.5',
  list: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01',
  dots: 'M12 7v.5M12 12v.5M12 17v.5',
  check: 'M5 12l5 5L20 6', x: 'M6 6l12 12M18 6L6 18', fwd: 'M15 7l5 5-5 5M20 12H8a4 4 0 00-4 4v2',
  edit: 'M4 20h4L20 8l-4-4L4 16z', file: 'M6 3h8l4 4v14H6zM14 3v4h4', lock: 'M6 11h12v10H6zM9 11V8a3 3 0 016 0v3',
  down: 'M12 5v14M6 13l6 6 6-6', bookmark: 'M6 4h12v17l-6-4-6 4z', copy: 'M8 8h12v12H8zM4 16V4h12',
  play: 'M7 4l12 8-12 8z', pause: 'M8 5h3v14H8zM13 5h3v14h-3z', globe: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 100-6 3 3 0 000 6z',
  'eye-off': 'M3 3l18 18M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24M6.61 6.61A18.45 18.45 0 001 12s4 8 11 8a10.94 10.94 0 005.39-1.39',
  speaker: 'M4 9v6h3l5 4V5L7 9z M15 9a3 3 0 010 6 M18 6a7 7 0 010 12',
  wave: 'M4 10v4 M8 6v12 M12 3v18 M16 6v12 M20 10v4',

  /* added for the reorganised chrome: context menus, the wallpaper picker,
     the profile sheet and the settings list all label their rows now */
  image: 'M4 5h16v14H4z M4 16.5l4.6-5 3.4 3.8 3-2.6L20 17 M9 9.6v.01',
  palette: 'M12 21a9 9 0 010-18c5 0 9 3.4 9 7.6 0 2.6-2.1 4.4-4.7 4.4H15a2 2 0 00-1.4 3.4A1.7 1.7 0 0112 21z M7.6 10.2v.01 M10.2 7.2v.01 M14.2 7.6v.01',
  bell: 'M6 16v-5a6 6 0 1112 0v5l2 2H4z M10 21h4',
  'bell-off': 'M3 3l18 18 M8.4 5.4A6 6 0 0118 11v5l1.6 1.6 M6 11v5l-2 2h12 M10 21h4',
  archive: 'M3 6h18v4H3z M5 10v10h14V10 M10 14h4',
  chevron: 'M9 6l6 6-6 6',
  'shield-lock': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 11h6v5H9z M10 11V9.5a2 2 0 014 0V11',
  'chat-dots': 'M12 3.5a8.5 8 0 11-4 15L3.5 20.5 5 16a8 8 0 017-12.500z M8 11.500v.01 M12 11.500v.01 M16 11.500v.01',
  access: 'M12 5v.01 M4 8.500l8 1.500 8-1.500 M12 10v5 M8.500 21l3.500-6 3.500 6',
  'phone-x': 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2 M15 4l5 5 M20 4l-5 5',
  download: 'M12 4v11 M7.5 11.5l4.5 4.5 4.5-4.5 M5 20h14',
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8z M4 21c0-4.1 3.6-6.6 8-6.6s8 2.5 8 6.6',
  eraser: 'M8.5 20H20 M4.5 16.2l7.3-7.3 5 5-4.4 4.4H8.5z M11.8 8.9l3.1-3.1 5 5-3.1 3.1',
  shield: 'M12 3l8 3v6c0 5-3.5 8.2-8 9.2-4.5-1-8-4.2-8-9.2V6z',
  sliders: 'M4 8h9 M17 8h3 M4 16h3 M11 16h9 M14 5.2v5.6 M8 13.2v5.6',
  folder: 'M3 7h6l2 2.4h10V20H3z',
  camera: 'M4 8h3.2L9 6h6l1.8 2H20v12H4z M12 17.4a3.6 3.6 0 100-7.2 3.6 3.6 0 000 7.2z',
  key: 'M14.5 9.5a4.2 4.2 0 10-4.7 4.2L8.4 15H6.6v2H4.6v2H2.5v-3.1l7.3-7.3a4.2 4.2 0 014.7-2z',
  logout: 'M10 5H5v14h5 M14.5 8.5l3.5 3.5-3.5 3.5 M9.5 12H18',
  broadcast: 'M12 14a2 2 0 100-4 2 2 0 000 4z M7.8 7.8a6 6 0 000 8.4 M16.2 7.8a6 6 0 010 8.4 M4.8 4.8a10 10 0 000 14.4 M19.2 4.8a10 10 0 010 14.4',
};

/* Filled artwork for the call controls, matching the platform call UI:
   a solid mic capsule over a stroked cradle, a display with an upward arrow,
   a speaker with two waves, a camcorder body plus lens wedge, and a solid
   handset (the hang-up button rotates it in CSS).

   The two "slashed" variants draw the diagonal twice: once fat in
   var(--glyph-cut) — the button's own background, set in call.css — so the
   line carves a visible gap through the glyph, then again thin in
   currentColor as the slash itself. Same trick the system icons use, and it
   keeps working when the button inverts to its light "off" state. */
const MIC_BODY = '<path fill="currentColor" stroke="none" d="M12 2.6a3.3 3.3 0 0 1 3.3 3.3v5.9a3.3 3.3 0 0 1-6.6 0V5.9A3.3 3.3 0 0 1 12 2.6Z"/>'
  + '<path stroke-width="2" d="M5.5 11.3a6.5 6.5 0 0 0 13 0M12 18v3.2"/>';
const CAM_BODY = '<path fill="currentColor" stroke="none" d="M4.1 6.4h8.5a2.3 2.3 0 0 1 2.3 2.3v6.6a2.3 2.3 0 0 1-2.3 2.3H4.1a2.3 2.3 0 0 1-2.3-2.3V8.7a2.3 2.3 0 0 1 2.3-2.3Z"/>'
  + '<path fill="currentColor" stroke="none" d="M16.4 10.9 21 8.05a.75.75 0 0 1 1.15.64v6.62a.75.75 0 0 1-1.15.64L16.4 13.1Z"/>';
const SLASH = '<path stroke="var(--glyph-cut, #3f3f3f)" stroke-width="3.6" d="M3.9 20.6 20.1 3.6"/>'
  + '<path stroke-width="2" d="M3.9 20.6 20.1 3.6"/>';

/* Two filled speech bubbles for the Chats rail tab — a large one leaning
   top-left with its tail down at 7 o'clock, and a smaller one behind it to
   the lower right. Both are solid, so this has to live in F: the stroked
   two-rectangle P.chat above stays in place for anything that still asks P
   for it, but F is checked first, so the rail picks this up with no change to
   index.html.

   The separation between the bubbles is a real hole in the small bubble's
   path, not a white stroke painted over the big one: its inner edge is an arc
   of radius R1+0.62 struck from the big bubble's own centre, which carves the
   crescent. That keeps the gap transparent, so it reads correctly on the
   light rail, the dark rail and the active tab's glass indicator alike —
   a white line would have shown up as a light smear on all three. */
const CHAT_BUBBLES =
  '<path fill="currentColor" stroke="none" d="M4.36 16.32A7.74 7.74 0 1 1 7.03 18.00L3.65 19.45A0.63 0.63 0 0 1 3.33 19.15L4.36 16.32Z"/>'
  + '<path fill="currentColor" stroke="none" d="M17.84 8.67A5.48 5.48 0 0 1 19.70 18.45L20.51 20.85A0.57 0.57 0 0 1 20.26 21.05L17.71 19.34A5.48 5.48 0 0 1 13.21 18.36A8.36 8.36 0 0 0 17.84 8.67Z"/>';

const F = {
  /* settings glyphs, traced from the reference (266 units = one 60px icon) */
  'x-back': '<g transform="scale(.09023)" stroke-width="20"><path d="M164 70L101 132L164 195"/></g>',
  'x-camera': '<g transform="scale(.09023)" stroke-width="18"><path d="M58 76L72 57Q75 55 80 55H152Q158 55 160 57L174 76H198Q220 77 220 99V184Q219 205 198 206H62Q42 205 41 184V99Q42 77 64 76Z"/><circle cx="130" cy="137" r="33"/><circle cx="188" cy="103" r="7" fill="currentColor" stroke="none"/></g>',
  'x-pencil': '<g transform="scale(.09023)" stroke-width="18"><path d="M61 204L64 170L175 59Q183 52 191 59L207 74Q214 83 207 91L95 204ZM157 77L190 110"/></g>',
  'x-info': '<g transform="scale(.09023)" stroke-width="18"><circle cx="133" cy="134" r="89"/><path d="M133 126V165" stroke-width="17"/><circle cx="133" cy="98" r="13" fill="currentColor" stroke="none"/></g>',
  'x-person': '<g transform="scale(.09023)" stroke-width="18"><circle cx="130" cy="85" r="43"/><path d="M51 214C53 178 87 156 130 156S207 178 209 214"/></g>',
  'x-shield': '<g transform="scale(.09023)" stroke-width="18"><path d="M133 36C154 50 185 62 219 66V126C219 174 186 208 133 232C80 208 49 174 49 126V66C82 62 112 50 133 36Z"/><path d="M96 133L122 157L170 108"/></g>',
  'x-eyeoff': '<g transform="scale(.09023)" stroke-width="18"><path d="M103 61Q116 56 134 56C180 56 215 90 236 131Q215 170 186 190M157 203Q146 206 134 206C86 206 52 172 30 131Q45 102 68 82M45 40L222 218"/><circle cx="133" cy="131" r="30"/></g>',
  'x-chat': '<g transform="scale(.09023)" stroke-width="18"><path d="M46 222L63 180C49 164 41 146 41 126C41 77 82 41 132 41S224 78 224 126S183 212 132 212Q111 212 95 205Z"/><circle cx="94" cy="126" r="13" fill="currentColor" stroke="none"/><circle cx="132" cy="126" r="13" fill="currentColor" stroke="none"/><circle cx="172" cy="126" r="13" fill="currentColor" stroke="none"/></g>',
  'x-bell': '<g transform="scale(.09023)" stroke-width="18"><path d="M45 184H217Q222 180 215 174C200 160 198 142 198 117C198 72 170 40 132 40S65 72 65 117C65 142 62 160 47 174Q40 180 45 184Z"/><circle cx="132" cy="37" r="15" fill="currentColor" stroke="none"/><path d="M115 212Q132 228 150 212" stroke-width="15"/></g>',
  'x-access': '<g transform="scale(.09023)" stroke-width="18"><circle cx="133" cy="50" r="20" fill="currentColor" stroke="none"/><path d="M48 80L104 95Q133 101 162 95L223 77M133 100V149M133 145L101 225M133 145L168 225" stroke-width="18"/><path d="M133 104V148" stroke-width="23"/></g>',
  'x-next': '<g transform="scale(.09023)" stroke-width="19"><path d="M110 89L157 135L109 182"/></g>',
  /* attach + chat menu glyphs */
  'm-shield-check': '<path d="M12 2.500l8 3v6c0 5-3.400 8.500-8 10-4.600-1.500-8-5-8-10v-6zM8.500 12l2.500 2.500 4.500-5"/>',
  'm-reply': '<path d="M9 5L4 10l5 5M4 10h9a7 7 0 017 7v2"/>',
  'm-forward': '<path d="M15 5l5 5-5 5M20 10h-9a7 7 0 00-7 7v2"/>',
  'm-copy': '<rect x="8" y="8" width="12" height="13" rx="2.500"/><path d="M16 4.500A2 2 0 0014 3H6a2.500 2.500 0 00-2.500 2.500V15a2 2 0 001.500 2"/>',
  'm-star': '<path d="M12 3l2.700 5.600 6.100.8-4.500 4.200 1.200 6.100L12 16.700l-5.500 3 1.200-6.100-4.500-4.200 6.100-.8z"/>',
  'm-bookmark': '<path d="M6 5a2 2 0 012-2h8a2 2 0 012 2v16l-6-4.500L6 21z"/>',
  'm-select': '<circle cx="12" cy="12" r="9.500"/><path d="M7.500 12.500l3 3 6-6.500"/>',
  'm-group-add': '<circle cx="9.500" cy="7" r="4.200"/><path d="M2 18.500c0-3 2.600-4.700 5-4.700h5c2.400 0 5 1.700 5 4.700v.500a2 2 0 01-2 2H4a2 2 0 01-2-2zM19 7v6M16 10h6"/>',
  'm-broadcast': '<circle cx="12" cy="12" r="2"/><path d="M7.500 8a6.5 6.5 0 000 8M16.500 8a6.500 6.500 0 010 8M4 5.500a11 11 0 000 13M20 5.500a11 11 0 010 13"/>',
  'm-link': '<circle cx="12" cy="12" r="10"/><path d="M11 9l1.500-1.500a2.800 2.800 0 014 4L15 13M13 15l-1.500 1.500a2.800 2.800 0 01-4-4L9 11M10 14l4-4"/>',
  'm-pushpin': '<path d="M7.500 3h9M9 3v6.500c0 1-.8 1.600-1.600 2.100C6.300 12.300 5.500 13.200 5.500 15h13c0-1.800-.8-2.700-1.900-3.400-.8-.5-1.6-1.1-1.6-2.1V3M12 15v7"/>',
  'm-bell': '<path d="M6 16v-5.500a6 6 0 0112 0V16l2 2.500H4zM10 21.500h4M12 2.500v2"/>',
  'm-bell-off': '<path d="M3.500 3l17 18M8 6a6 6 0 0110 4.500V15M6 10v6l-2 2.500h13M10 21.500h4M12 2.500v2"/>',
  'm-archive': '<rect x="3" y="3.500" width="18" height="5" rx="1.500"/><path d="M4.500 8.500V18a2.500 2.500 0 002.500 2.500h10a2.500 2.500 0 002.500-2.500V8.500M9.500 13h5"/>',
  'm-check': '<path d="M4 12.500l5 5L20 6.500"/>',
  'm-stop': '<rect x="6.500" y="6.500" width="11" height="11" rx="2.800" fill="currentColor" stroke="none"/>',
  /* view-once: a dashed ring with a "1" (waiting to be opened), and the same
     ring with a check (already opened). pathLength lets CSS draw the check in. */
  'm-once': '<circle cx="12" cy="12" r="9.200" stroke-width="1.800" stroke-dasharray="2.100 3.150"/><path d="M10.300 9.700l2-1.500v7.600"/>',
  'm-once-done': '<circle cx="12" cy="12" r="9.200" stroke-width="1.800" stroke-dasharray="2.100 3.150"/><path class="once-tick" pathLength="1" d="M8.500 12.300l2.600 2.600 4.500-5.200"/>',
  'm-info': '<circle cx="12" cy="12" r="9.500"/><path d="M12 11v6M12 7.500h.01"/>',
  'm-photo': '<rect x="3" y="3.5" width="18" height="17" rx="3.5"/><circle cx="8.5" cy="8.8" r="1.4"/><path d="M4 18.5l5.2-5.3 3.3 3 3.8-4.2 4.7 5"/>',
  'm-camera': '<path d="M3 9a2.5 2.5 0 012.5-2.5H7l1.6-2.3h6.8L17 6.5h1.5A2.5 2.5 0 0121 9v8a2.5 2.5 0 01-2.5 2.5h-13A2.5 2.5 0 013 17z"/><circle cx="12" cy="13" r="3.6"/>',
  'm-doc': '<rect x="4.5" y="3" width="15" height="18" rx="2.8"/><path d="M13.5 3v5.5h3V6.8h3"/><path d="M9.5 17l2-2.8 2 2.8z"/>',
  'm-pin': '<path d="M12 21.5c-4.6-4.6-7.3-8-7.3-11.700a7.3 7.3 0 0114.6 0c0 3.700-2.700 7.100-7.300 11.700z"/><circle cx="12" cy="9.800" r="2.500"/>',
  'm-person': '<circle cx="12" cy="7" r="4.2"/><path d="M4 18.500c0-3 2.600-4.700 5-4.700h6c2.400 0 5 1.700 5 4.700v.500a2 2 0 01-2 2H6a2 2 0 01-2-2z"/>',
  'm-poll': '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  'm-schedule': '<path d="M5 6.200A9.200 9.200 0 1012 3a9.200 9.200 0 00-5 1.500"/><path d="M3.500 3.800L5 6.700l3-.5M12 7.500V12h4"/>',
  'm-search': '<circle cx="10.500" cy="10.500" r="7.500"/><path d="M16 16l5 5"/>',
  'm-highlights': '<path d="M9 5h12M9 12h12M9 19h12"/><path fill="currentColor" stroke-width=".6" d="M3.500 2.800l.65 1.500 1.6.15-1.2 1.05.35 1.6-1.4-.85-1.4.85.35-1.6-1.2-1.050 1.600-.15zM3.500 9.800l.65 1.500 1.6.15-1.2 1.05.35 1.6-1.4-.85-1.4.85.35-1.6-1.2-1.050 1.600-.15zM3.500 16.800l.65 1.500 1.6.15-1.2 1.05.35 1.6-1.4-.85-1.4.85.35-1.6-1.2-1.050 1.600-.15z"/>',
  'm-catchup': '<circle cx="12" cy="8" r="6"/><path d="M10.300 14v6a1.700 1.700 0 003.400 0v-6"/>',
  'm-palette': '<path d="M12 21.500a9.500 9.500 0 110-19c5.200 0 9.500 3.500 9.500 8 0 2.800-2.200 4.500-4.800 4.500h-1.900c-1.700 0-2.300 1.900-1.200 3.200 1.100 1.400.3 3.300-1.600 3.300z"/><path stroke-width="2.600" d="M7 12h.01M8.500 7.800h.01M12.500 6.300h.01M16.500 8.500h.01"/>',
  'm-folder': '<path d="M3 7a2.500 2.500 0 012.500-2.500h3.800l2.4 2.500h6.800A2.500 2.500 0 0121 9.500v8a2.500 2.500 0 01-2.500 2.500h-13A2.500 2.500 0 013 17.500zM3 10.500h18"/>',
  'm-export': '<path d="M8 9H6.500a2 2 0 00-2 2v8.500a2 2 0 002 2h11a2 2 0 002-2V11a2 2 0 00-2-2H16M12 15V2.500M8.500 6L12 2.500 15.500 6"/>',
  'm-trash': '<path d="M3.500 6h17M9 6V4.500A1.500 1.500 0 0110.500 3h3A1.500 1.500 0 0115 4.500V6M5.500 6l1 13a2 2 0 002 2h7a2 2 0 002-2l1-13M10 10.500v6M14 10.500v6"/>',
  // Material "more_vert": three solid dots; colour comes from currentColor
  'more-vert': '<circle cx="12" cy="5" r="2.1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="2.1" fill="currentColor" stroke="none"/>',
  chat: CHAT_BUBBLES,
  'mic-fill': MIC_BODY,
  'mic-off-fill': MIC_BODY + SLASH,
  'video-fill': CAM_BODY,
  'video-off-fill': CAM_BODY + SLASH,
  'screen-fill': '<rect x="2.7" y="4.9" width="18.6" height="13.1" rx="3.2" stroke-width="1.9"/>'
    + '<path fill="currentColor" stroke="none" d="M12 7.9l3.6 3.8h-2.45v3.9h-2.3v-3.9H8.4L12 7.9Z"/>',
  'screen-off-fill': '<rect x="2.7" y="4.9" width="18.6" height="13.1" rx="3.2" stroke-width="1.9"/>'
    + '<path fill="currentColor" stroke="none" d="M12 7.9l3.6 3.8h-2.45v3.9h-2.3v-3.9H8.4L12 7.9Z"/>' + SLASH,
  'speaker-fill': '<path fill="currentColor" stroke="none" d="M12.05 3.5a.9.9 0 0 1 .95.9v15.2a.9.9 0 0 1-1.5.67L7.1 16.35H4.2A1.2 1.2 0 0 1 3 15.15V8.85a1.2 1.2 0 0 1 1.2-1.2h2.9l4.4-3.92a.9.9 0 0 1 .55-.23Z"/>'
    + '<path stroke-width="1.9" d="M16.4 9.2a4 4 0 0 1 0 5.6M19.1 6.6a8 8 0 0 1 0 10.8"/>',
  'phone-fill': '<path fill="currentColor" stroke="none" d="M7.6 2.9c.85-.42 1.88-.1 2.35.72l1.55 2.7c.45.79.22 1.79-.53 2.3l-1.2.83a10.9 10.9 0 0 0 4.05 4.05l.83-1.2c.51-.75 1.51-.98 2.3-.53l2.7 1.55c.82.47 1.14 1.5.72 2.35l-.93 1.87c-.4.8-1.26 1.26-2.14 1.14C10.6 18.5 5.5 13.4 4.6 5.97c-.12-.88.34-1.74 1.14-2.14l1.86-.93Z"/>',
  'mic-round-fill': MIC_BODY,
};
F['phone-down-fill'] = F['phone-fill'];

export function icon(name, size = 20, cls = '') {
  const attrs = `viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ''}`;
  if (F[name]) return `<svg ${attrs}>${F[name]}</svg>`;
  const d = P[name] || P.info;
  return `<svg ${attrs}>${d.split('M').filter(Boolean).map(seg => `<path d="M${seg.trim()}"/>`).join('')}</svg>`;
}
export function paintIcons(root = document) {
  $$('.ico', root).forEach(el => {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    // 'ico' itself is dropped (it is a 20px placeholder box, wrong for the
    // real icon), every other class is carried over to the <svg>.
    const keep = [...el.classList].filter(c => c !== 'ico').join(' ');
    el.outerHTML = icon(el.textContent.trim(), Number(el.dataset.size) || 20, keep);
  });
}
export const iconEl = (name, size) => {
  const s = h('span'); s.innerHTML = icon(name, size); return s.firstChild;
};
/* Re-draws the glyph inside a live button (mute / camera toggles) without
   touching the button, its classes or its handlers. */
export function swapIcon(host, name, size = 20) {
  const cur = host.querySelector('svg, .ico');
  if (!cur) return;
  const keep = cur.tagName === 'svg'
    ? (cur.getAttribute('class') || '')
    : [...cur.classList].filter(c => c !== 'ico').join(' ');
  const box = h('span');
  box.innerHTML = icon(name, size, keep);
  cur.replaceWith(box.firstChild);
}

/* Settings tab shows the signed-in person's own photo once they have one —
   same idea as the reference nav, where the last destination is a live
   avatar rather than a generic icon. No photo yet: keep the gear, since a
   blank/initials circle there reads as "broken image," not "you." Callers:
   once at boot (app.js, right after loadMe()) and again the moment the
   photo changes (settings.js changePhoto()) so it never goes stale. */
export function paintRailAvatar(me) {
  const slot = $('#rail-avatar');
  if (!slot) return;
  const url = me?.photo_url || null;
  if (!url) { slot.innerHTML = `<span class="ico">gear</span>`; paintIcons(slot); return; }
  const img = h('img', { alt: '', src: url, onerror: () => { slot.innerHTML = `<span class="ico">gear</span>`; paintIcons(slot); } });
  clear(slot); slot.append(img);
}

/* ── shared nav-tab state (keeps the sliding glass indicator in sync
   with whichever code path switches the active tab) ────────────────── */
export function setActiveNav(name) {
  const nav = $('.rail-nav');
  $$('.rail-nav .rail-btn[data-nav]').forEach((b, i) => {
    const on = b.dataset.nav === name;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', String(on));
    if (on) nav?.style.setProperty('--rail-i', String(i));
  });
}

/* ── time ──────────────────────────────────────────── */
const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDay  = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
export const clock = d => fmtTime.format(new Date(d));
export function dayLabel(d) {
  const x = new Date(d), now = new Date();
  const days = Math.round((new Date(now.toDateString()) - new Date(x.toDateString())) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return fmtDay.format(x);
}
export function shortWhen(d) {
  if (!d) return '';
  const x = new Date(d), now = new Date();
  if (x.toDateString() === now.toDateString()) return clock(x);
  const days = Math.round((new Date(now.toDateString()) - new Date(x.toDateString())) / 86400000);
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(x);
  return new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }).format(x);
}
export function lastSeenText(p) {
  if (p?.is_online) return 'online';
  if (!p?.last_seen) return '';
  const mins = Math.floor((Date.now() - new Date(p.last_seen)) / 60000);
  if (mins < 1) return 'last seen just now';
  if (mins < 60) return `last seen ${mins}m ago`;
  return `last seen ${shortWhen(p.last_seen)}`;
}
export const dur = s => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const bytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

/* ── feedback ────────────────────────────────────── */
export function toast(msg, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), text: msg });
  $('#toasts').append(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, bad ? 4200 : 2400);
}
// #toasts is one global container shared by every screen. A "bad" toast
// (e.g. the malformed-link message from friendlyMessage() below) sits for
// 4.2s — long enough that switching chats or nav tabs right after triggering
// one carries it onto a screen that has nothing to do with it, making a
// real error look like random noise. Call this from navigation entry points
// (goto(), openChat(), closeChat()) so a toast never outlives the screen
// that caused it.
export function clearToasts() {
  $$('#toasts .toast').forEach(t => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); });
}
// A handful of Postgres/PostgREST errors are common enough, and ugly enough
// raw, that they're worth translating. oops() is the shared catch-all handler
// (calls, reactions, group edits, message sends all funnel through it), so
// this has to stay generic rather than assuming "send" specifically.
// 42501 is Postgres's SQLSTATE for "row rejected by an RLS policy" — the
// with-check clauses involved (can_send/is_admin/etc.) don't tell us which
// sub-condition failed, so the copy stays honest about the real possible
// causes instead of guessing one. In practice the most common trigger is a
// stale auth session (e.g. the tab sat backgrounded long enough that the
// access token wasn't refreshed in time) — composer.js already retries a
// failed send once after a session refresh before this message can even
// show, so by the time someone sees this it's usually genuinely a
// permission issue, not just a token that needed refreshing.
// URIError comes from decodeURIComponent() on a link that lost a percent
// escape somewhere between being shared and being tapped (chat apps and
// link shorteners do mangle them); "URI malformed" on its own tells the
// person nothing about what to do next.
// NotAllowedError is what getUserMedia/getDisplayMedia throw when the person
// dismissed the browser prompt, and NotFoundError when there is no such
// device — both used to surface as bare DOMException text.
// Anything we haven't special-cased still falls through to the raw message,
// so new/unexpected errors are never hidden.
function friendlyMessage(e) {
  if (e?.code === '42501') return "That didn't go through — you may be blocked, have left this chat, or it needs admin rights. If that's not it, try signing out and back in.";
  if (e instanceof URIError || /URI malformed|Provided URL is malformed/i.test(e?.message || '')) {
    return 'That link looks damaged — ask for it again, or paste it in full rather than tapping a preview.';
  }
  if (/invalid invite/i.test(e?.message || '')) {
    return "That invite link doesn't work anymore — it may have been reset, or the group may be gone. Ask for a fresh one.";
  }
  if (e?.name === 'NotAllowedError') return 'Permission was not given, so nothing started. You can allow it and try again.';
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'No usable microphone or camera was found on this device.';
  if (e?.name === 'NotReadableError') return 'Another app is holding the camera or microphone. Close it and try again.';
  return e?.message || String(e);
}
export const oops = e => {
  console.error(e);
  // No connection is not a failure to shout about: one calm note, not a red toast per request.
  if (e?.name === 'OfflineError' || isNetworkError(e)) {
    if ($('#toasts .toast.offline')) return;
    toast(e?.name === 'OfflineError' ? e.message : 'You are offline. This will work once you are back online.');
    $('#toasts').lastElementChild?.classList.add('offline');
    return;
  }
  toast(friendlyMessage(e), true);
};

/* Clipboard, with the fallbacks the async API needs on mobile: it is absent
   on older WebKit and rejects outright inside some in-app browsers, and a
   bare navigator.clipboard.writeText() there throws where nobody catches it,
   so "Copy" silently did nothing. */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); toast('Copied'); return true; }
  } catch { /* fall through */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', top: '0', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) { toast('Copied'); return true; }
  } catch { /* fall through */ }
  toast('Could not copy automatically — press and hold the link to copy it.', true);
  return false;
}
export async function shareLink(url, title = 'STAY') {
  try {
    if (navigator.share) { await navigator.share({ title, url }); return true; }
  } catch (e) {
    if (e?.name === 'AbortError') return false;   // person closed the share sheet
  }
  return copyText(url);
}

export function modal(...nodes) {
  const dlg = $('#modal'), body = clear($('#modal-body'));
  const closeBtn = h('button', { class: 'modal-close', type: 'button', 'aria-label': 'Close', onclick: closeModal },
    h('span', { class: 'ico' }, 'x'));
  body.append(closeBtn, ...nodes.filter(Boolean));
  dlg.showModal();
  pushLayer('modal', closeModal);
  paintIcons(body);
  return dlg;
}
export const closeModal = () => $('#modal').close();
// A tap on the backdrop (the ::backdrop layer, which is the dialog element
// itself, outside #modal-body) closes the dialog — the same "tap anywhere
// outside to dismiss" behaviour the context-menu scrim already had. Bound
// once at module load rather than per-open, since #modal never remounts.
$('#modal')?.addEventListener('click', e => { if (e.target === $('#modal')) closeModal(); });
// Closed by any route (buttons, Escape, a tap outside): release its Back-button entry.
// If another dialog was opened in the same tick, the dialog is open again — keep the entry.
$('#modal')?.addEventListener('close', () => { if (!$('#modal').open) popLayer('modal'); });
export function confirmBox(title, note, okLabel = 'Confirm') {
  return new Promise(res => {
    modal(
      h('h3', { class: 'display', text: title }),
      note && h('p', { class: 'muted', text: note }),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn ghost', onclick: () => { closeModal(); res(false); } }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { closeModal(); res(true); } }, okLabel)));
  });
}
export function promptBox(title, { label = '', value = '', type = 'text', note = '', ok = 'Save' } = {}) {
  return new Promise(res => {
    const input = h('input', { type, value });
    modal(
      h('h3', { class: 'display', text: title }),
      note && h('p', { class: 'hint', text: note }),
      h('label', {}, label, input),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn ghost', onclick: () => { closeModal(); res(null); } }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { closeModal(); res(input.value); } }, ok)));
    input.focus();
  });
}

/* ── context menu ─────────────────────────────────────────────────────────
   What long-pressing a chat used to open was the same 560px-wide dialog used
   for forms — centred, tall, and nowhere near the thumb that summoned it.
   This is a real context menu instead: a compact card that appears at the
   press, aligned to whichever side of the screen the press came from, with a
   scrim you can tap anywhere to back out. Every menu also ends in a
   Cancel button, because "tap outside" is not discoverable on a phone.

   items: [{ label, icon, trail, danger, on, onclick } | { sep: true }] */
let openPop = null;

export function closePop() {
  const s = openPop;
  openPop = null;
  if (!s) return;
  popLayer('pop');
  s.classList.remove('is-open');
  setTimeout(() => s.remove(), 170);
}

export function popMenu(items, opts = {}) {
  closePop();
  const scrim = h('div', { class: 'pop-scrim' });
  const menu = h('div', { class: 'pop-menu', role: 'menu' });
  if (opts.title) menu.append(h('div', { class: 'pop-title', text: opts.title }));
  items.flat(3).filter(Boolean).forEach(it => {
    if (it.sep) { menu.append(h('div', { class: 'pop-sep' })); return; }
    const b = h('button', {
      class: 'pop-item' + (it.danger ? ' danger' : '') + (it.on ? ' is-on' : ''),
      role: 'menuitem', type: 'button',
      onclick: async e => {
        e.stopPropagation();
        closePop();
        try { await it.onclick?.(); } catch (err) { oops(err); }
      },
    });
    b.append(it.icon ? iconEl(it.icon, 22) : h('span', { class: 'pop-gap' }));
    b.append(h('span', { class: 'pop-label', text: it.label }));
    if (it.trail) b.append(h('small', { text: it.trail }));
    menu.append(b);
  });
  // Added before placePop() so the menu is measured at its full height.
  menu.append(h('button', { class: 'pop-item pop-cancel', type: 'button', onclick: closePop },
    h('span', { class: 'pop-label', text: 'Cancel' })));
  // iOS Safari only applies :active (the press effect) with a touch listener.
  menu.addEventListener('touchstart', () => {}, { passive: true });
  scrim.append(menu);
  document.body.append(scrim);
  placePop(menu, opts);
  openPop = scrim;
  pushLayer('pop', closePop);
  requestAnimationFrame(() => scrim.classList.add('is-open'));
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) closePop(); });
  return scrim;
}

/* Rubber-band pull for menus with nothing to scroll. Taller menus keep the
   browser's own scrolling, momentum and edge bounce. */
function placePop(menu, { x, y, anchor }) {
  const pad = 12;
  const r = anchor?.getBoundingClientRect?.();
  const px = x ?? (r ? r.right : innerWidth / 2);
  const py = y ?? (r ? r.bottom + 6 : innerHeight / 2);
  const w = menu.offsetWidth, mh = menu.offsetHeight;
  // A press past the middle of the screen opens leftwards from the finger, so
  // the card never runs off the edge and never hides what was pressed.
  let left = px > innerWidth / 2 ? px - w : px;
  left = Math.min(Math.max(pad, left), Math.max(pad, innerWidth - w - pad));
  let top = py + 4;
  if (top + mh > innerHeight - pad) top = py - mh - 4;
  top = Math.min(Math.max(pad, top), Math.max(pad, innerHeight - mh - pad));
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
  menu.style.transformOrigin = `${Math.round(px - left)}px ${Math.round(py - top)}px`;
}

/* Long-press that survives a scrolling list: a finger that travels more than
   10px is scrolling, not pressing, so the timer is dropped. Returns nothing —
   read el.dataset.pressed in your click handler to swallow the tap that would
   otherwise follow the menu opening. */
export function longPress(el, fn, ms = 460) {
  let timer = null, sx = 0, sy = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    sx = e.clientX; sy = e.clientY;
    stop();
    timer = setTimeout(() => {
      timer = null;
      el.dataset.pressed = '1';
      try { navigator.vibrate?.(12); } catch { /* not everywhere */ }
      fn({ x: sx, y: sy });
    }, ms);
  }, { passive: true });
  el.addEventListener('pointermove', e => {
    if (timer && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) stop();
  }, { passive: true });
  el.addEventListener('pointerup', stop, { passive: true });
  el.addEventListener('pointercancel', stop, { passive: true });
}

/* Press and slide: the item under the finger grows, the rest step back, and
   lifting picks it. Listens on window so a long-press can carry straight on
   into the menu it opened without lifting. */
let scrub = null;
const hotAt = t => {
  const el = document.elementFromPoint(t.clientX, t.clientY)?.closest('.pop-item');
  return el && openPop.contains(el) ? el : null;
};
/* One highlight that glides between items, like a drop of liquid. */
function heat(el) {
  if (el === scrub.hot) return;
  const menu = openPop.querySelector('.pop-menu');
  const glide = menu.querySelector('.pop-glide') || menu.appendChild(h('i', { class: 'pop-glide', 'aria-hidden': 'true' }));
  scrub.hot?.classList.remove('is-hot');
  el?.classList.add('is-hot');
  menu.classList.toggle('is-scrub', !!el);
  if (el) {
    // first appearance lands in place; after that it travels
    const first = !glide.style.height;
    if (first) glide.style.transition = 'none';
    Object.assign(glide.style, { width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`, translate: `${el.offsetLeft}px ${el.offsetTop}px` });
    if (first) { void glide.offsetWidth; glide.style.transition = ''; }
    if (scrub.moved) navigator.vibrate?.(5);
  }
  scrub.hot = el;
}
/* Size and light follow the finger continuously, not item by item, and the
   whole menu leans a little when the finger runs past its top or bottom. */
function flow(y) {
  const menu = openPop.querySelector('.pop-menu'), r = menu.getBoundingClientRect();
  for (const it of menu.querySelectorAll('.pop-item')) {
    const near = Math.max(0, 1 - Math.abs(y - r.top - it.offsetTop - it.offsetHeight / 2) / 110);
    const k = near * near * (3 - 2 * near);
    it.style.scale = scrub.hot ? String(0.94 + 0.12 * k) : '';
    it.style.opacity = scrub.hot ? String(0.55 + 0.45 * k) : '';
  }
  const over = y < r.top ? y - r.top : y > r.bottom ? y - r.bottom : 0;
  menu.style.translate = over ? `0 ${Math.sign(over) * 14 * (1 - 1 / (Math.abs(over) / 60 + 1))}px` : '';
}
function settle() {
  const menu = openPop?.querySelector('.pop-menu');
  if (!menu) return;
  menu.style.translate = '';
  for (const it of menu.querySelectorAll('.pop-item')) it.style.scale = it.style.opacity = '';
}
globalThis.addEventListener('touchstart', e => {
  scrub = null;
  if (!openPop || !e.target.closest?.('.pop-menu')) return;
  const t = e.touches[0];
  scrub = { x: t.clientX, y: t.clientY, hot: null, moved: false };
  heat(hotAt(t));
  flow(t.clientY);
}, { passive: true, capture: true });
globalThis.addEventListener('touchmove', e => {
  if (!openPop) return;
  const t = e.touches[0], menu = openPop.querySelector('.pop-menu');
  if (menu.scrollHeight > menu.clientHeight + 1) { if (scrub) heat(null); scrub = null; return; }
  scrub ||= { x: t.clientX, y: t.clientY, hot: null, moved: false };
  if (e.cancelable) e.preventDefault();
  e.stopPropagation();
  if (Math.hypot(t.clientX - scrub.x, t.clientY - scrub.y) > 12) scrub.moved = true;
  if (scrub.moved) { heat(hotAt(t)); flow(t.clientY); }
}, { passive: false, capture: true });
const lift = e => {
  if (!scrub || !openPop) { scrub = null; return; }
  const { hot, moved } = scrub;
  heat(null);
  settle();
  scrub = null;
  if (!moved || e.type === 'touchcancel') return;    // a plain tap clicks by itself
  if (e.cancelable) e.preventDefault();
  const pressed = e.target.closest?.('[data-pressed]');
  if (pressed) delete pressed.dataset.pressed;
  hot?.click();
};
globalThis.addEventListener('touchend', lift, { passive: false, capture: true });
globalThis.addEventListener('touchcancel', lift, { capture: true });

addEventListener('keydown', e => {
  if (e.key === 'Escape' && openPop) { e.stopPropagation(); closePop(); }
}, true);

export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
// w[0] used to grab the first UTF-16 *code unit*, not the first character.
// For a name/group starting with an emoji or other astral-plane character
// (2 code units), that sliced off a lone surrogate. A lone surrogate is
// invalid UTF-16 on its own, and encodeURIComponent() throws URIError
// ("URI malformed") the moment avatarData() below tries to encode it —
// which oops() then mislabels as a damaged-link toast, since it pattern-
// matches on that same error text. [...w][0] iterates by code point, so it
// grabs the whole emoji instead of half of it.
export const initials = n => (n || '?').trim().split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('').toUpperCase();
export const uuid = () => crypto.randomUUID();
export const linkify = txt => esc(txt).replace(/(https?:\/\/[^\s<]+)/g,
  u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
  .replace(/(^|\s)@([\w]+)/g, '$1<b>@$2</b>');
// Agent replies only: headings, bullets, ---, **bold**, *italic*, `code` and ``` blocks.
// Built on linkify, so the text is already escaped. Code blocks are left untouched.
export const mdLite = txt => linkify(txt).split(/(```[\s\S]*?```)/g).map((seg, i) => i % 2
  ? seg.replace(/```(?:\w+\n)?([\s\S]*?)```/, '<pre><code>$1</code></pre>')
  : seg
    .replace(/^#{1,6}[ \t]+(.+)$/gm, '<b>$1</b>')
    .replace(/^[ \t]*([-*_])\1{2,}[ \t]*$/gm, '')
    .replace(/^([ \t]*)[*-][ \t]+/gm, '$1\u2022 ')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<i>$2</i>')).join('');
export const firstUrl = txt => (txt || '').match(/https?:\/\/[^\s]+/)?.[0] || null;

export const avatarData = name => {
  const svg = mark => `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" rx="64" fill="#d9d2c7"/><text x="64" y="80" font-family="sans-serif" font-size="48" fill="#4a4438" text-anchor="middle">${mark}</text></svg>`;
  try {
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg(initials(name)));
  } catch {
    // initials() is surrogate-safe now, but this stays as a hard floor: no
    // future bad input here should ever crash a profile/contact/group panel
    // again the way an unpaired surrogate used to.
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg('?'));
  }
};
