// Gooey "+" menu: the button's blob stretches out into a chain of liquid
// bubbles that pull away from it, overshoot, and settle; closing sucks them
// back into the button.
//
// How it works
//   · Every bubble is a plain circle inside ONE container that has an SVG
//     blur + alpha-threshold filter (#stay-goo). Where two circles are close the
//     blurred alphas add up past the threshold, so they fuse into a single
//     shape with a neck that stretches and snaps as they separate.
//   · Icons and labels live in a second, unfiltered layer (a filter would blur
//     them) and follow the same keyframes, so they ride inside their bubbles.
//   · Only transform and opacity are animated. The filtered box is trimmed to
//     the column the bubbles travel in, not the whole screen, so it stays cheap
//     on a phone.
//   · Reduced motion (OS setting or STAY's own) skips all of this and uses the
//     normal pop menu, so nothing is ever lost.
import { h, iconEl, oops, popMenu } from './util.js';
import { reduced } from './motion.js';

const NS = 'http://www.w3.org/2000/svg';
let current = null;

function ensureFilter() {
  if (document.getElementById('stay-goo-defs')) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.id = 'stay-goo-defs';
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
  svg.innerHTML = `<defs><filter id="stay-goo" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur"/>
    <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -8"/>
  </filter></defs>`;
  document.body.append(svg);
}

const motionOff = () => reduced() || document.documentElement.dataset.motion === 'reduce';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function closeGoo(instant = false) { current?.close(instant); }

/* Same item shape as popMenu: { label, icon, onclick, danger?, sep? }. */
export function gooMenu(items, { anchor, title } = {}) {
  closeGoo(true);
  const list = items.flat(3).filter(it => it && !it.sep);
  if (!anchor?.getBoundingClientRect || !list.length || motionOff()
      || !(window.CSS && CSS.supports && CSS.supports('filter', 'url(#stay-goo)'))) {
    return popMenu(items, { anchor, title });
  }
  ensureFilter();

  const r = anchor.getBoundingClientRect();
  const base = Math.max(36, Math.min(r.width, r.height));
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const n = list.length;
  const dirY = cy > innerHeight * 0.5 ? -1 : 1;          // grow away from the nearer edge
  const side = cx < innerWidth / 2 ? 1 : -1;             // labels go toward the open side
  const safeTop = 12 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0);
  const room = (dirY < 0 ? cy - safeTop : innerHeight - cy - 12) - base / 2 - 8;
  const step = clamp(room / n, 46, 66);
  const D = Math.min(52, step - 8);

  const farY = cy + dirY * n * step;
  const pad = 26, boxW = D + pad * 2;
  const boxTop = Math.min(cy, farY) - D / 2 - pad;
  const boxH = Math.abs(farY - cy) + D + pad * 2;
  const bx = boxW / 2, by = cy - boxTop;                 // anchor centre inside the filtered box

  const layer = h('div', { class: 'goo', role: 'menu', 'aria-label': title || 'Menu' });
  const scrim = h('div', { class: 'goo-scrim' });
  const blobs = h('div', { class: 'goo-blobs' });
  blobs.style.cssText = `left:${cx - boxW / 2}px;top:${boxTop}px;width:${boxW}px;height:${boxH}px`;
  const ui = h('div', { class: 'goo-ui' });

  const dot = (el, x, y, size) => { el.style.cssText += `;width:${size}px;height:${size}px;left:${x - size / 2}px;top:${y - size / 2}px`; };

  const baseBlob = h('i', { class: 'goo-blob goo-base' });
  dot(baseBlob, bx, by, base);
  blobs.append(baseBlob);

  const rows = list.map((it, i) => {
    const ty = dirY * (i + 1) * step;
    const blob = h('i', { class: 'goo-blob goo-item' });
    dot(blob, bx, by, D);
    blob.style.setProperty('--ty', `${ty}px`);
    blob.style.setProperty('--i', String(i));
    blobs.append(blob);

    const btn = h('button', {
      class: 'goo-row' + (side < 0 ? ' is-left' : '') + (it.danger ? ' danger' : ''),
      type: 'button', role: 'menuitem', 'aria-label': it.label,
      onclick: async e => {
        e.stopPropagation();
        close();
        try { await it.onclick?.(); } catch (err) { oops(err); }
      },
    }, h('span', { class: 'goo-ico' }, it.icon ? iconEl(it.icon, 22) : null),
       h('span', { class: 'goo-label' }, it.label));
    // icon circle centred on the bubble; the label hangs off the open side
    btn.style.cssText = `top:${cy - D / 2}px;height:${D}px;--D:${D}px;` +
      (side > 0 ? `left:${cx - D / 2}px` : `right:${innerWidth - (cx + D / 2)}px`);
    btn.style.setProperty('--ty', `${ty}px`);
    btn.style.setProperty('--i', String(i));
    ui.append(btn);
    return btn;
  });

  const x = h('button', { class: 'goo-x', type: 'button', 'aria-label': 'Close menu', onclick: e => { e.stopPropagation(); close(); } },
    iconEl('plus', Math.round(base * 0.5)));
  x.style.cssText = `left:${cx - base / 2}px;top:${cy - base / 2}px;width:${base}px;height:${base}px`;
  ui.append(x);

  layer.append(scrim, blobs, ui);
  layer.style.setProperty('--n', String(n));
  document.body.append(layer);
  try { navigator.vibrate?.(8); } catch { /* not supported */ }

  let closed = false, timer = 0;
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  const onResize = () => close(true);
  function teardown() {
    clearTimeout(timer);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', onResize);
    layer.remove();
    if (current === handle) current = null;
    try { anchor.focus?.({ preventScroll: true }); } catch { /* gone */ }
  }
  function close(instant = false) {
    if (closed) return;
    closed = true;
    if (instant || motionOff()) return teardown();
    layer.classList.remove('is-open');
    layer.classList.add('is-closing');
    timer = setTimeout(teardown, 340 + n * 22);
  }
  scrim.addEventListener('pointerdown', () => close());
  addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);

  const handle = { close, layer };
  current = handle;
  // one frame so the closed pose is painted, then the keyframes take over
  requestAnimationFrame(() => { layer.classList.add('is-open'); rows[0]?.focus({ preventScroll: true }); });
  return layer;
}
