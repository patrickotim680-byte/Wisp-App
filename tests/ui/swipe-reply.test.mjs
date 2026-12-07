// Swipe-to-reply gesture (js/thread.js → attachSwipeReply).
//
// thread.js is a browser module that pulls in the DB layer, so it can't be
// imported under Node. Instead this lifts the gesture block out of the source
// (everything between the SWIPE_ARM constant and bubble()) and runs it against
// jsdom with simulated pointer events. If that block is renamed or moved the
// extraction fails loudly rather than silently testing nothing.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const src = readFileSync(new URL('../../js/thread.js', import.meta.url), 'utf8');
const from = src.indexOf('const SWIPE_ARM');
const to = src.indexOf('function bubble(m, showAuthor)');
if (from < 0 || to < from) throw new Error('could not locate the swipe-to-reply block in js/thread.js');

const { window } = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
const { document } = window;

const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  kids.forEach(k => k && el.append(k));
  return el;
};
const iconEl = () => document.createElement('svg');
const S = { selection: new Set() };
let replied = null;
let buzzes = 0;
const nav = { vibrate: () => { buzzes++; } };
const attach = new Function('h', 'iconEl', 'S', 'setReply', 'navigator', `${src.slice(from, to)}; return attachSwipeReply;`)(
  h, iconEl, S, m => { replied = m; }, nav
);

const msg = () => {
  const el = document.createElement('div');
  el.className = 'msg in';
  el.setPointerCapture = () => {};
  document.body.append(el);
  return el;
};
const ptr = (type, x, y, extra = {}) =>
  Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), { clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }, extra);
const drag = (el, steps, extra) => steps.forEach(([type, x, y]) => el.dispatchEvent(ptr(type, x, y, extra)));

let failed = 0;
const check = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failed++; };
const m = { id: 'm1' };

// A long rightward drag arms, buzzes once, and replies on release.
let el = msg(); attach(el, m);
drag(el, [['pointerdown', 10, 100], ['pointermove', 40, 102], ['pointermove', 120, 104]]);
check(el.classList.contains('swiping') && el.classList.contains('armed'), 'long right drag arms the reply');
check(el.style.getPropertyValue('--pull') === '66px', 'pull is damped to 0.6x of the finger travel');
drag(el, [['pointerup', 120, 104]]);
check(replied === m, 'release while armed replies to that message');
check(buzzes === 1, 'one haptic tick on arming, not one per move');
check(el.classList.contains('swipe-back') && !el.classList.contains('swiping'), 'glides back after release');

// The click the browser synthesises after a drag is not a tap — swallow it once.
let clicks = 0; el.addEventListener('click', () => clicks++);
el.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
check(clicks === 0, 'the click following a drag is swallowed');
el.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
check(clicks === 1, 'the next genuine tap goes through');

// Things that must never reply.
const never = (name, setup) => { replied = null; setup(); check(replied === null, name); };
never('short drag (under the arming distance)', () => {
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 10, 100], ['pointermove', 50, 100], ['pointerup', 50, 100]]);
});
never('vertical-dominant drag is left to scrolling', () => {
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 10, 100], ['pointermove', 20, 160], ['pointermove', 140, 170], ['pointerup', 140, 170]]);
});
never('leftward drag', () => {
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 100, 100], ['pointermove', 20, 100], ['pointerup', 20, 100]]);
});
never('mouse input (hover toolbar covers desktop)', () => {
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 10, 100], ['pointermove', 150, 100], ['pointerup', 150, 100]], { pointerType: 'mouse' });
});
never('while selecting messages', () => {
  S.selection.add('x');
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 10, 100], ['pointermove', 150, 100], ['pointerup', 150, 100]]);
  S.selection.clear();
});
never('pointercancel mid-swipe', () => {
  const e = msg(); attach(e, m); drag(e, [['pointerdown', 10, 100], ['pointermove', 150, 100], ['pointercancel', 150, 100]]);
});

el = msg(); attach(el, { deleted_all: true });
check(!el.querySelector('.swipe-cue'), 'deleted messages are not swipeable');

if (failed) { console.error(`\n${failed} swipe-to-reply check(s) failed`); process.exit(1); }
console.log('\nall swipe-to-reply checks passed');
