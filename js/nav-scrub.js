/* Press and slide on the main nav bar. Hold a finger on it (or start sliding)
   and the glass lens follows the finger in any direction, up or down included:
   only the sideways position counts. Lift to open the tab under it. A plain
   tap, the keyboard and the tab handlers in app.js are untouched; lifting
   just clicks the chosen tab button, so navigation runs the normal path. */
const HOLD_MS = 220;   // press this long to start
const MOVE_PX = 12;    // or move this far, in any direction, to start at once

/* Where the lens sits (0 = first tab, n-1 = last) for a finger at x. */
export const lensPos = (x, left, width, n, pad = 6) => {
  const cell = (width - pad * 2) / n;
  return Math.min(n - 1, Math.max(0, (x - left - pad) / cell - 0.5));
};

function init() {
  const nav = document.getElementById('rail-nav');
  if (!nav) return;
  const tabs = () => [...nav.querySelectorAll('.rail-btn[data-nav]')];
  const buzz = ms => { try { navigator.vibrate?.(ms); } catch { /* not everywhere */ } };
  let id = null, timer = null, sx = 0, sy = 0, lastX = 0, live = false, from = '0', hot = -1, swallow = false;

  const update = x => {
    const r = nav.getBoundingClientRect(), t = tabs();
    if (!t.length) return;
    const p = lensPos(x, r.left, r.width, t.length), i = Math.round(p);
    nav.style.setProperty('--rail-i', p.toFixed(3));
    if (i === hot) return;
    if (hot !== -1) buzz(6);
    hot = i;
    t.forEach((b, k) => b.classList.toggle('is-hot', k === i));
  };

  const begin = () => {
    clearTimeout(timer); timer = null;
    if (id === null) return;
    live = true; hot = -1;
    nav.classList.add('is-scrub');
    try { nav.setPointerCapture(id); } catch { /* pointer already gone */ }
    buzz(12);
    update(lastX);
  };

  const end = commit => {
    clearTimeout(timer); timer = null;
    const was = live;
    live = false; id = null;
    if (!was) return;
    const t = tabs(), target = t[hot];
    nav.classList.remove('is-scrub');
    t.forEach(b => b.classList.remove('is-hot'));
    swallow = true; setTimeout(() => { swallow = false; }, 350);
    if (commit && target && !target.classList.contains('is-on')) {
      nav.style.setProperty('--rail-i', String(hot));
      target.click();
    } else {
      nav.style.setProperty('--rail-i', from);   // same tab or cancelled: lens springs back
    }
    hot = -1;
  };

  nav.addEventListener('pointerdown', e => {
    if (e.button > 0 || id !== null) return;
    id = e.pointerId; sx = lastX = e.clientX; sy = e.clientY; live = false;
    from = getComputedStyle(nav).getPropertyValue('--rail-i').trim() || '0';
    timer = setTimeout(begin, HOLD_MS);
  });
  nav.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return;
    lastX = e.clientX;
    if (live) { update(lastX); return; }
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > MOVE_PX) begin();
  });
  nav.addEventListener('pointerup', e => { if (e.pointerId === id) end(true); });
  nav.addEventListener('pointercancel', e => { if (e.pointerId === id) end(false); });
  // The click that follows a slide must not also fire a tab button.
  nav.addEventListener('click', e => { if (swallow) { e.stopPropagation(); e.preventDefault(); } }, true);
  nav.addEventListener('contextmenu', e => { if (live || timer) e.preventDefault(); });
}

if (typeof document !== 'undefined') init();
