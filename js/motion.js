// Drag or hold-and-slide on the tab bar, plus arrival animation for new messages.
const nav = document.querySelector('#rail-nav');
const glow = nav.querySelector('.rail-glow');
const tabs = [...nav.querySelectorAll('.rail-btn')];
let g = null, swallow = false;

function slide(x) {
  const r = nav.getBoundingClientRect(), w = (r.width - 12) / tabs.length;
  const px = Math.max(0, Math.min(r.width - 12 - w, x - r.left - 6 - w / 2));
  g.i = Math.round(px / w);
  glow.style.transform = `translateX(${px}px)`;
  tabs.forEach((t, i) => t.classList.toggle('is-hover', i === g.i));
}
function lift() {
  if (!g || g.on) return;
  g.on = true;
  nav.setPointerCapture(g.id);
  nav.classList.add('is-sliding');
  navigator.vibrate?.(8);
  slide(g.x);
}
function end(commit) {
  if (!g) return;
  const { on, i, timer } = g;
  clearTimeout(timer);
  g = null;
  if (!on) return;
  nav.classList.remove('is-sliding');
  tabs.forEach(t => t.classList.remove('is-hover'));
  glow.style.transform = '';
  if (commit) tabs[i].click();
  // eat the browser's own click that follows the release
  swallow = true;
  setTimeout(() => { swallow = false; }, 60);
}
nav.addEventListener('pointerdown', e => {
  if (e.button || g) return;
  g = { id: e.pointerId, x: e.clientX, start: e.clientX, on: false, i: 0, timer: setTimeout(lift, 180) };
});
nav.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return;
  g.x = e.clientX;
  if (!g.on && Math.abs(g.x - g.start) > 8) lift();
  if (g.on) slide(g.x);
});
nav.addEventListener('pointerup', () => end(true));
nav.addEventListener('pointercancel', () => end(false));
nav.addEventListener('contextmenu', e => e.preventDefault());
nav.addEventListener('click', e => {
  if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); }
}, true);

// Animate only messages that arrive in a chat already on screen: not the first
// load, a chat switch, older history, or a re-render of what was there.
const thread = document.querySelector('#thread');
let seen = new Set();
new MutationObserver(() => {
  const msgs = [...thread.querySelectorAll('.msg[data-mid]')];
  if (!msgs.length) return;
  const fresh = msgs.filter(m => !seen.has(m.dataset.mid));
  if (fresh.length < msgs.length && fresh.length <= 3 && fresh.includes(msgs.at(-1))) {
    fresh.forEach(m => m.classList.add('arrive'));
  }
  seen = new Set(msgs.map(m => m.dataset.mid));
}).observe(thread, { childList: true, subtree: true });

// soft fade when the list changes tab
const title = document.querySelector('#list-title');
new MutationObserver(() => {
  document.querySelector('#list-body').animate?.(
    matchMedia('(prefers-reduced-motion: reduce)').matches ? [] :
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
    { duration: 320, easing: 'cubic-bezier(.32,.72,0,1)' });
}).observe(title, { childList: true });
