/* Wisp motion system: one place for timing, easing, reduced-motion handling
   and the few animation helpers every screen shares.

   Rules of the road
   - Only opacity and transform are animated on hot paths (GPU composited).
     The two exceptions, expand()/collapse(), animate height once, on a small
     element, and never while the user is scrolling.
   - Durations: press 180ms, menus / dialogs 240ms, screens 300ms.
   - Easing is a decelerating iOS-style curve. No overshoot, no bounce, except
     --mo-spring (a press let go of) and the media viewer's springs (js/spring.js).
   - prefers-reduced-motion: helpers resolve instantly, CSS durations drop to 1ms.
   - Nothing here delays an action: callbacks run immediately, or after at
     most one short exit animation that can be skipped by reduced motion. */

export const MOTION = {
  fast: 180,
  base: 240,
  menu: 240,
  screen: 300,
  ease: 'cubic-bezier(.32,.72,0,1)',      // iOS-like decelerate, the default
  easeOut: 'cubic-bezier(.22,1,.36,1)',   // entering things
  easeIn: 'cubic-bezier(.4,0,1,1)',       // leaving things
  easeInOut: 'cubic-bezier(.65,0,.35,1)', // things that stay on screen and move
  spring: 'cubic-bezier(.34,1.45,.64,1)', // a small overshoot, for things let go of (press release)
};

const mql = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reduced = () => !!(mql && mql.matches);

const CSS = `
:root{--mo-fast:${MOTION.fast}ms;--mo-base:${MOTION.base}ms;--mo-menu:${MOTION.menu}ms;--mo-screen:${MOTION.screen}ms;
  --mo-ease:${MOTION.ease};--mo-ease-out:${MOTION.easeOut};--mo-ease-in:${MOTION.easeIn};--mo-ease-in-out:${MOTION.easeInOut};--mo-spring:${MOTION.spring}}
@keyframes mo-fade{from{opacity:0}to{opacity:1}}
@keyframes mo-fade-up{from{opacity:0;transform:translate3d(0,8px,0)}to{opacity:1;transform:none}}
@keyframes mo-drop{from{opacity:0;transform:translate3d(0,-6px,0)}to{opacity:1;transform:none}}
@keyframes mo-pop{from{opacity:0;transform:scale(.8)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){
  :root{--mo-fast:1ms;--mo-base:1ms;--mo-menu:1ms;--mo-screen:1ms}
  .cx *,.cx *::before,.cx *::after,.md *,.md *::before,.md *::after,
  #side .settings-screen *,#side .settings-screen *::before,#side .settings-screen *::after{
    animation-duration:1ms!important;animation-delay:0s!important;transition-duration:1ms!important;transition-delay:0s!important}
}
`;

export function ensureMotion() {
  if (typeof document === 'undefined' || document.getElementById('mo-css')) return;
  const s = document.createElement('style');
  s.id = 'mo-css';
  s.textContent = CSS;
  document.head.prepend(s); // first, so screen styles can override
}

const NOOP = { finished: Promise.resolve(), cancel() {}, finish() {} };

/* Thin wrapper over the Web Animations API that respects reduced motion. */
export function animate(el, frames, opts = {}) {
  if (!el || !el.animate || reduced()) return NOOP;
  try {
    return el.animate(frames, { duration: MOTION.base, easing: MOTION.ease, fill: 'backwards', ...opts });
  } catch { return NOOP; }
}

/* Fade + small directional move into place. */
export function enter(el, { x = 0, y = 8, scale = 1, delay = 0, duration = MOTION.base, easing = MOTION.easeOut } = {}) {
  const from = `translate3d(${x}px,${y}px,0)${scale !== 1 ? ` scale(${scale})` : ''}`;
  return animate(el, [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { delay, duration, easing });
}

/* Enter several siblings one after another. Capped, so long lists never lag. */
export function stagger(els, { step = 28, max = 8, delay = 0, ...opts } = {}) {
  Array.from(els).forEach((el, i) => enter(el, { ...opts, delay: delay + Math.min(i, max) * step }));
}

/* Run `done` right after a short exit animation (or immediately when motion is
   reduced). Calls `done` exactly once, even if the button is hammered. */
export function leave(el, done, { x = 14, y = 0, duration = MOTION.fast } = {}) {
  if (!el || reduced() || !el.animate || el._moLeaving) { done?.(); return; }
  el._moLeaving = true;
  const a = el.animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate3d(${x}px,${y}px,0)` }],
    { duration, easing: MOTION.easeIn, fill: 'forwards' });
  const finish = () => {
    done?.();
    // if the host keeps the node around, put it back so it can be reused
    requestAnimationFrame(() => { a.cancel(); el._moLeaving = false; });
  };
  a.finished.then(finish, finish);
}

/* The "no" of a UI: a damped side-to-side shake (each swing smaller than the
   last, like a head shaking), plus a short haptic buzz where the device has one.
   With reduced motion it does not move at all; the red state alone says it. */
export function shake(el, { distance = 11, duration = 520 } = {}) {
  try { navigator.vibrate?.([24, 40, 18]); } catch { /* no haptics here */ }
  if (!el || !el.animate || reduced()) return NOOP;
  const d = distance;
  const swing = [0, -d, d * 0.85, -d * 0.62, d * 0.42, -d * 0.24, d * 0.1, 0];
  return el.animate(
    swing.map((x, i) => ({ transform: `translate3d(${x}px,0,0)${i && i < swing.length - 1 ? ` rotate(${x * 0.04}deg)` : ''}`, offset: i / (swing.length - 1) })),
    { duration, easing: 'cubic-bezier(.36,.07,.19,.97)' });
}

/* Replace a label's text with a quick cross-fade. */
export function swapText(el, text, { y = 4 } = {}) {
  if (!el || el.textContent === text) return;
  el.textContent = text;
  enter(el, { y, duration: MOTION.fast });
}

let tok = 0;
/* Reveal a hidden block by growing it. Give the element overflow:hidden. */
export async function expand(el, { duration = MOTION.base } = {}) {
  if (!el) return;
  const mine = el._moTok = ++tok;
  el.getAnimations?.().forEach(a => a.cancel());
  el.hidden = false;
  if (reduced() || !el.animate) return;
  const full = el.scrollHeight;
  const a = el.animate([{ height: '0px', opacity: 0 }, { height: `${full}px`, opacity: 1 }],
    { duration, easing: MOTION.ease });
  try { await a.finished; } catch { /* cancelled by a newer call */ }
  if (el._moTok === mine) a.cancel();
}

/* Hide a block by shrinking it, then set hidden. */
export async function collapse(el, { duration = MOTION.fast } = {}) {
  if (!el || el.hidden) return;
  const mine = el._moTok = ++tok;
  el.getAnimations?.().forEach(a => a.cancel());
  if (reduced() || !el.animate) { el.hidden = true; return; }
  const a = el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }],
    { duration, easing: MOTION.easeInOut, fill: 'forwards' });
  try { await a.finished; } catch { return; }
  if (el._moTok === mine) { el.hidden = true; a.cancel(); }
}

/* Run fn once the node is in the document (hosts like openSide() may attach it
   a tick later). Starts before the next paint, so there is no flash of the
   final state. */
export function whenAttached(el, fn, tries = 3) {
  const go = n => requestAnimationFrame(() => {
    if (el.isConnected) fn(); else if (n > 0) go(n - 1);
  });
  go(tries);
}
