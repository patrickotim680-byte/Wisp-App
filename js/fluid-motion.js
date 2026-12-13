/* Physical motion layered over the existing UI: shared elements, draggable
   sheet, list FLIP, send lift, edge-swipe back, touch glow, blur-up. */
import { spring, step, SPRINGS } from './spring.js';
import { reduced } from './motion.js';
import { closeModal } from './util.js';

const $ = s => document.querySelector(s);
const off = () => reduced() || document.documentElement.dataset.motion === 'reduce';
const buzz = () => navigator.vibrate?.(8);

/* One spring family for CSS/WAAPI too: sample the spring into linear(). */
const ease = (() => {
  const { stiffness, damping } = SPRINGS.flight, pts = [0];
  let x = 0, v = 0;
  for (let i = 1; i <= 144; i++) {
    [x, v] = step(x, v, 1, stiffness, damping);
    if (i % 4 === 0) pts.push(+x.toFixed(3));
  }
  pts.push(1);
  const l = `linear(${pts.join(',')})`;
  return globalThis.CSS?.supports('animation-timing-function', l) ? l : 'cubic-bezier(.32,.72,0,1)';
})();
const SPRING_MS = 600;
const play = (el, frames, o) => el.animate(frames, { duration: SPRING_MS, easing: ease, ...o });

/* 1. Shared element: avatar and name travel from the row into the header. */
function fly(from, target) {
  if (!from || !target) return;
  const to = target.getBoundingClientRect(), a = from.rect;
  if (!to.width || !a.width) return;
  const g = from.node;
  Object.assign(g.style, { position: 'fixed', left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`,
    height: `${to.height}px`, margin: 0, zIndex: 50, pointerEvents: 'none', transformOrigin: '0 0', whiteSpace: 'nowrap' });
  document.body.append(g);
  target.style.opacity = '0';
  const s = from.text ? 1 : a.width / to.width;
  const done = () => { g.remove(); target.style.opacity = ''; };
  play(g, [{ transform: `translate(${a.left - to.left}px,${a.top - to.top}px) scale(${s})` }, { transform: 'none' }])
    .finished.then(done, done);
}
const snap = (el, text) => el && { rect: el.getBoundingClientRect(), node: el.cloneNode(true), text };
$('#list-body')?.addEventListener('click', e => {
  const row = e.target.closest('.row');
  if (!row || row.dataset.pressed || off()) return;
  const av = snap(row.querySelector('.av')), name = snap(row.querySelector('.row-name'), true);
  const head = $('#conv-name'), before = head.textContent, t0 = performance.now();
  (function wait() {
    if (head.textContent === name?.node.textContent && $('#app').classList.contains('on-conv')) {
      fly(av, $('#btn-conv-photo')); fly(name, head);
    } else if (performance.now() - t0 < 500 && (head.textContent === before)) requestAnimationFrame(wait);
  })();
}, true);

/* 2. Sheet: exit animation, plus drag down to dismiss with release velocity. */
const dlg = $('#modal');
if (dlg) {
  const close = dlg.close.bind(dlg), show = dlg.showModal.bind(dlg);
  let exit = null;
  const reset = () => { dlg.style.translate = ''; dlg.style.removeProperty('--drag'); };
  dlg.close = v => {
    if (off() || !dlg.open) { close(v); return reset(); }
    if (exit) return;
    exit = dlg.animate([{ opacity: 1 }, { opacity: 0, translate: '0 60px' }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
    exit.onfinish = () => { const x = exit; exit = null; close(v); x.cancel(); reset(); };
  };
  dlg.showModal = () => {
    if (exit) { exit.cancel(); exit = null; close(); }   // same-tick reopen behaves as before
    reset(); show();
  };
  let drag = null, anim = null;
  const paint = y => {
    dlg.style.translate = `0 ${y}px`;
    dlg.style.setProperty('--drag', Math.min(1, Math.max(0, y / dlg.offsetHeight)));
  };
  dlg.addEventListener('touchstart', e => {
    if (off() || e.target.closest('input,textarea,select,[type=range],canvas')) return;
    for (let n = e.target; n && n !== dlg.parentNode; n = n.parentElement) if (n.scrollTop > 0) return;
    anim?.stop();
    const y = e.touches[0].clientY, at = parseFloat(dlg.style.translate.split(' ')[1]) || 0;
    drag = { y0: y - at, y: at, t: e.timeStamp, v: 0, on: false };
  }, { passive: true });
  dlg.addEventListener('touchmove', e => {
    if (!drag) return;
    const y = e.touches[0].clientY - drag.y0;
    if (!drag.on && y < 8) { if (y < -8) drag = null; return; }
    drag.on = true; e.preventDefault();
    drag.v = (y - drag.y) / Math.max(1, e.timeStamp - drag.t) * 1000;
    drag.y = y; drag.t = e.timeStamp;
    paint(y < 0 ? y * 0.2 : y);
  }, { passive: false });
  const end = () => {
    if (!drag?.on) { drag = null; return; }
    const { y, v } = drag; drag = null;
    if (y + v * 0.15 > dlg.offsetHeight * 0.4) { buzz(); closeModal(); return; }
    anim = spring({ ...SPRINGS.settle, from: y, to: 0, velocity: v, restDelta: 0.5, restSpeed: 5 }, paint);
  };
  dlg.addEventListener('touchend', end);
  dlg.addEventListener('touchcancel', end);
}

/* 4. FLIP: chat rows glide to their new place after every list repaint. */
const list = $('#list-body');
let tops = new Map();
if (list) new MutationObserver(() => {
  const next = new Map();
  for (const row of list.querySelectorAll('.row[data-id]')) {
    const top = row.offsetTop, old = tops.get(row.dataset.id);
    next.set(row.dataset.id, top);
    if (old !== undefined && old !== top && !off()) play(row, [{ transform: `translateY(${old - top}px)` }, { transform: 'none' }]);
  }
  if (next.size) tops = next;
}).observe(list, { childList: true, subtree: true });

/* 5. Send lift from the composer, and a small pop on reactions. */
let sentAt = 0;
const arm = () => { if ($('#input').value.trim()) sentAt = performance.now(); };
$('#btn-send')?.addEventListener('click', arm, true);
$('#input')?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) arm(); }, true);
const thread = $('#thread');
if (thread) new MutationObserver(muts => {
  if (off() || performance.now() - sentAt > 800) return;
  const msg = muts.flatMap(m => [...m.addedNodes]).filter(n => n.matches?.('.msg')).pop();
  if (!msg) return;
  sentAt = 0;
  const dy = $('#input').getBoundingClientRect().top - msg.getBoundingClientRect().top;
  play(msg, [{ transform: `translateY(${dy}px) scale(.96)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }]);
}).observe(thread, { childList: true, subtree: true });
thread?.addEventListener('click', e => {
  const r = e.target.closest('.react');
  if (r && !off()) { buzz(); play(r, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 350 }); }
}, true);

/* 7. Edge swipe back: the chat follows the finger, the list sits underneath. */
const app = $('#app'), conv = $('.conv'), pane = $('#list-pane');
let listDisplay = 'flex', back = null;
if (app && conv && pane) {
  const paint = x => {
    const p = Math.min(1, Math.max(0, x / innerWidth));
    conv.style.transform = `translateX(${x}px)`;
    pane.style.transform = `scale(${0.95 + 0.05 * p})`;
    pane.style.filter = `brightness(${0.7 + 0.3 * p})`;
  };
  const clean = () => {
    for (const k of ['transform', 'zIndex', 'animation']) conv.style[k] = '';
    for (const k of ['display', 'gridArea', 'transform', 'filter', 'animation']) pane.style[k] = '';
  };
  conv.addEventListener('touchstart', e => {
    const t = e.touches[0];
    if (!app.classList.contains('on-conv')) listDisplay = getComputedStyle(pane).display;
    if (off() || innerWidth >= 900) return;
    if (t.clientX > 72 || (t.clientX > 40 && e.target.closest('.msg,.composer'))) return;
    back = { x0: t.clientX, y0: t.clientY, x: 0, t: e.timeStamp, v: 0, on: false };
  }, { passive: true });
  conv.addEventListener('touchmove', e => {
    if (!back) return;
    const x = e.touches[0].clientX - back.x0, y = e.touches[0].clientY - back.y0;
    if (!back.on) {
      if (Math.abs(y) > 12) { back = null; return; }
      if (x < 10) return;
      back.on = true;
      Object.assign(pane.style, { display: listDisplay, gridArea: getComputedStyle(conv).gridArea, animation: 'none' });
      Object.assign(conv.style, { zIndex: 2, animation: 'none' });
    }
    e.preventDefault(); e.stopPropagation();
    back.v = (x - back.x) / Math.max(1, e.timeStamp - back.t) * 1000;
    back.x = Math.max(0, x); back.t = e.timeStamp;
    paint(back.x);
  }, { passive: false, capture: true });
  const end = () => {
    if (!back?.on) { back = null; return; }
    const { x, v } = back; back = null;
    const go = x + v * 0.15 > innerWidth * 0.4;
    spring({ ...SPRINGS.glide, from: x, to: go ? innerWidth : 0, velocity: v, restDelta: 0.5, restSpeed: 5 }, paint)
      .finished.then(() => {
        if (go) { buzz(); pane.style.animation = 'none'; $('#btn-back').click(); }
        clean();
      });
  };
  conv.addEventListener('touchend', end);
  conv.addEventListener('touchcancel', end);
}

/* 8. Glow under the finger. */
list?.addEventListener('pointerdown', e => {
  const row = e.target.closest('.row');
  if (!row) return;
  const r = row.getBoundingClientRect();
  row.style.setProperty('--gx', `${e.clientX - r.left}px`);
  row.style.setProperty('--gy', `${e.clientY - r.top}px`);
});

/* 9. Blur-up: images that were still loading resolve from soft to sharp. */
document.addEventListener('load', e => {
  const i = e.target;
  if (i.tagName === 'IMG' && !off() && performance.now() > 3000 && !i.closest('#modal'))
    i.animate([{ filter: 'blur(10px)', opacity: 0.4 }, { filter: 'blur(0)', opacity: 1 }], { duration: 350, easing: 'ease-out' });
}, true);

/* Photo grows from where it was tapped into the profile card or full viewer. */
let origin = null;
document.addEventListener('click', e => {
  const el = e.target.closest?.('#btn-conv-photo,.profile-face');
  const img = el?.querySelector('img');
  if (img) origin = { rect: img.getBoundingClientRect(), t: performance.now() };
}, true);
function grow(img) {
  const from = origin;
  if (!img || !from || off() || performance.now() - from.t > 2500) return;
  const go = () => requestAnimationFrame(() => {
    const to = img.getBoundingClientRect(), a = from.rect;
    if (!to.width) return;
    play(img, [{ transformOrigin: '0 0', transform: `translate(${a.left - to.left}px,${a.top - to.top}px) scale(${a.width / to.width},${a.height / to.height})` },
      { transformOrigin: '0 0', transform: 'none' }]);
  });
  if (img.complete) go(); else img.addEventListener('load', go, { once: true });
}
const added = (muts, sel) => muts.flatMap(m => [...m.addedNodes]).filter(n => n.matches?.(sel));

/* Photo viewer and menus arriving on <body>. */
new MutationObserver(muts => {
  grow(added(muts, '.photo-view')[0]?.querySelector('img'));
  if (!off()) for (const m of added(muts, '.pop-menu')) play(m, [{ scale: '.85' }, { scale: '1' }]);
}).observe(document.body, { childList: true });
const sheet = $('#modal-body');
if (sheet) new MutationObserver(() => grow(sheet.querySelector('.profile-face img'))).observe(sheet, { childList: true });

/* Send button and tick morphs. */
const morph = el => el && !off() && play(el, [{ scale: '.3', opacity: 0 }, { scale: '1', opacity: 1 }]);
$('#btn-send')?.addEventListener('click', () => { if (sentAt) morph($('#btn-send .ico')); }, true);
if (thread) new MutationObserver(muts => added(muts, '.ticks').forEach(morph)).observe(thread, { childList: true, subtree: true });

/* Particle burst on reactions. */
thread?.addEventListener('click', e => {
  if (!e.target.closest('.react') || off()) return;
  for (let i = 0; i < 8; i++) {
    const d = document.createElement('i'), a = i * Math.PI / 4;
    d.className = 'fm-dot';
    d.style.left = `${e.clientX}px`; d.style.top = `${e.clientY}px`;
    document.body.append(d);
    d.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(a) * 34}px,${Math.sin(a) * 34}px) scale(.2)`, opacity: 0 }],
      { duration: 450, easing: 'cubic-bezier(.22,1,.36,1)' }).onfinish = () => d.remove();
  }
}, true);

/* Skeleton hands over to real rows in a short stagger. */
let skeleton = !!list?.querySelector('.row-skel');
if (list) new MutationObserver(() => {
  if (list.querySelector('.row-skel')) { skeleton = true; return; }
  const rows = [...list.querySelectorAll('.row')];
  if (!skeleton || !rows.length) return;
  skeleton = false;
  if (!off()) rows.slice(0, 10).forEach((r, i) => r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: i * 35, fill: 'backwards' }));
}).observe(list, { childList: true });
