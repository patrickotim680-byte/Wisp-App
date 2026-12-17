// One app-wide audio player and a floating in-app video window, so playback
// carries on while you move between chats and screens.
import { h, dur } from './util.js';

export const audio = typeof Audio === 'function' ? new Audio() : new EventTarget(); // tests have no Audio
let key = null, bar, label, toggle, ico, fill, tNow, tAll, shown = '', raf = 0;

/* Progress ring around a round play button: a flat arc that fills as the audio plays. */
export const RING = '<svg class="ring" viewBox="0 0 32 32" aria-hidden="true"><circle class="ring-bg" cx="16" cy="16" r="14.5"/><circle class="ring-fg" cx="16" cy="16" r="14.5"/></svg>';
const RING_LEN = 2 * Math.PI * 14.5;
export function setRing(root, f) {
  const fg = root?.querySelector?.('.ring-fg');
  if (fg) fg.style.strokeDashoffset = String(RING_LEN * (1 - Math.min(1, Math.max(0, f || 0))));
}
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M9 6.2v11.6L18.2 12z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.4"/><rect x="13.5" y="5" width="4" height="14" rx="1.4"/></svg>';
const frac = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(1, (audio.currentTime || 0) / audio.duration) : 0);
const subs = new Set();
const emit = () => subs.forEach(fn => fn());
/* fn runs on every change; it drops itself once its element has left the page. */
export function watch(el, fn) {
  let seen = false;
  const run = () => { if (el.isConnected) seen = true; else if (seen) return subs.delete(run); fn(); };
  subs.add(run); run();
}
export const isCurrent = k => key === k;

/* play() rejects with AbortError when a pause(), a new src or the end of the clip lands
   while it is still starting. That is a normal race, not a failure, so it is swallowed. */
const aborted = e => e?.name === 'AbortError' || /interrupted/i.test(e?.message || '');
const safePlay = async () => { try { await audio.play(); } catch (e) { if (!aborted(e)) throw e; } };
let loadId = 0;

export async function playTrack(k, title, getUrl) {
  if (key === k && audio.src) return audio.paused ? safePlay() : audio.pause();
  const mine = ++loadId; // a later tap supersedes this load, even for the same track
  audio.pause(); key = k;
  const url = await getUrl();
  if (mine !== loadId) return; // another track was tapped while this one loaded
  if (!url) {
    key = null;
    const off = navigator.onLine === false;
    const err = new Error(off ? 'Not downloaded yet. Connect to the internet to play this.' : 'That file is not available.');
    if (off) err.name = 'OfflineError';
    throw err;
  }
  audio.src = url;
  showBar(title);
  await safePlay();
}
function stop() {
  audio.pause(); audio.removeAttribute('src'); key = null; bar?.remove(); bar = null;
  document.body.classList.remove('has-np'); emit();
}
function paint() {
  if (!bar) return;
  const f = frac(), st = audio.paused ? 'play' : 'pause';
  if (st !== shown) { shown = st; ico.innerHTML = st === 'play' ? PLAY_SVG : PAUSE_SVG; }
  setRing(toggle, f);
  fill.style.width = `${f * 100}%`;
  tNow.textContent = dur(audio.currentTime || 0);
  tAll.textContent = Number.isFinite(audio.duration) ? dur(audio.duration) : '--:--';
}
// timeupdate only fires a few times a second; a frame loop keeps the ring and bar smooth.
function loop() {
  raf = 0; paint();
  if (bar && !audio.paused && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(loop);
}
function showBar(title) {
  if (!bar) {
    toggle = h('button', { class: 'np-play', type: 'button', 'aria-label': 'Play or pause', onclick: () => (audio.paused ? safePlay().catch(() => {}) : audio.pause()) });
    toggle.innerHTML = `${RING}<span class="np-ico"></span>`;
    ico = toggle.querySelector('.np-ico'); shown = '';
    label = h('span', { class: 'np-title' });
    tNow = h('span'); tAll = h('span');
    const info = h('div', { class: 'np-info' }, label, h('div', { class: 'np-times' }, tNow, ' / ', tAll));
    const close = h('button', { class: 'np-close', type: 'button', 'aria-label': 'Close player', onclick: stop }, '\u2715');
    fill = h('i', { class: 'np-fill' });
    const track = h('div', { class: 'np-track', role: 'slider', 'aria-label': 'Seek' }, h('b', { class: 'np-rail' }), fill);
    // Tap or drag the bar to jump to any point.
    let down = false;
    const seekAt = e => {
      const r = track.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)));
      if (Number.isFinite(audio.duration)) audio.currentTime = f * audio.duration;
      paint();
    };
    track.addEventListener('pointerdown', e => { down = true; track.setPointerCapture(e.pointerId); seekAt(e); });
    track.addEventListener('pointermove', e => { if (down) seekAt(e); });
    const up = () => { down = false; };
    track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    bar = h('div', { class: 'np' }, track, toggle, info, close);
    document.body.append(bar);
    document.body.classList.add('has-np');
  }
  label.textContent = title;
  paint();
}
['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange'].forEach(type => audio.addEventListener(type, () => {
  paint();
  if (bar && !audio.paused && !raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(loop);
  emit();
}));

let pip;
export function floatVideo(src, time = 0) {
  pip?.remove();
  audio.pause();
  const video = h('video', { src, controls: true, autoplay: true, playsinline: true });
  video.addEventListener('loadedmetadata', () => { video.currentTime = time; }, { once: true });
  const grip = h('div', { class: 'pip-grip' }, h('span'), h('button', { type: 'button', 'aria-label': 'Close video', onclick: () => pip.remove() }, '\u2715'));
  pip = h('div', { class: 'pip' }, grip, video);
  let from = null;
  grip.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    from = { x: e.clientX - pip.offsetLeft, y: e.clientY - pip.offsetTop };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', e => {
    if (!from) return;
    pip.style.left = `${Math.max(0, Math.min(innerWidth - pip.offsetWidth, e.clientX - from.x))}px`;
    pip.style.top = `${Math.max(0, Math.min(innerHeight - pip.offsetHeight, e.clientY - from.y))}px`;
    pip.style.right = 'auto';
  });
  grip.addEventListener('pointerup', () => { from = null; });
  document.body.append(pip);
}
