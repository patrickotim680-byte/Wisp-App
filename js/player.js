// One app-wide audio player and a floating in-app video window, so playback
// carries on while you move between chats and screens.
import { h } from './util.js';

export const audio = typeof Audio === 'function' ? new Audio() : new EventTarget(); // tests have no Audio
let key = null, bar, label, toggle;
const subs = new Set();
const emit = () => subs.forEach(fn => fn());
/* fn runs on every change; it drops itself once its element has left the page. */
export function watch(el, fn) {
  let seen = false;
  const run = () => { if (el.isConnected) seen = true; else if (seen) return subs.delete(run); fn(); };
  subs.add(run); run();
}
export const isCurrent = k => key === k;

export async function playTrack(k, title, getUrl) {
  if (key === k) return audio.paused ? audio.play() : audio.pause();
  audio.pause(); key = k;
  const url = await getUrl();
  if (key !== k) return; // another track was tapped while this one loaded
  if (!url) { key = null; throw new Error('That file is not available.'); }
  audio.src = url;
  showBar(title);
  await audio.play();
}
function stop() { audio.pause(); audio.removeAttribute('src'); key = null; bar?.remove(); bar = null; emit(); }
function showBar(title) {
  if (!bar) {
    toggle = h('button', { type: 'button', 'aria-label': 'Play or pause', onclick: () => (audio.paused ? audio.play() : audio.pause()) });
    label = h('span');
    bar = h('div', { class: 'np' }, toggle, label, h('button', { type: 'button', 'aria-label': 'Close player', onclick: stop }, '\u2715'), h('i'));
    document.body.append(bar);
  }
  label.textContent = title;
}
['play', 'pause', 'ended', 'timeupdate'].forEach(type => audio.addEventListener(type, () => {
  if (bar) {
    toggle.textContent = audio.paused ? '\u25B6\uFE0E' : '\u275A\u275A';
    bar.lastChild.style.width = `${Number.isFinite(audio.duration) ? (audio.currentTime / audio.duration) * 100 : 0}%`;
  }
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
