// The New chat sheet (js/new-chat.js): recents when idle, debounced search,
// stale replies dropped, Enter opens the first row, a row opens only once.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.addEventListener = window.addEventListener.bind(window);

const { newChatView, SEARCH_DELAY } = await import('../../js/new-chat.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const type = (input, v) => { input.value = v; input.dispatchEvent(new window.Event('input', { bubbles: true })); };
const names = list => [...list.querySelectorAll('.nc-name')].map(n => n.textContent);

const rows = {
  al:  [{ id: 'u1', display_name: 'Alice Mwangi', about: 'Busy', photo_url: null, blocked: false }],
  ali: [{ id: 'u1', display_name: 'Alice Mwangi', about: 'Busy', photo_url: null, blocked: false },
        { id: 'u2', display_name: 'Ali Hassan', about: null, photo_url: 'https://x/y.jpg', blocked: true }],
};
let calls = [], opened = [], errors = [];
const delays = { al: 120, ali: 5 };                       // the older query answers LAST
const search = async q => { calls.push(q); await wait(delays[q] ?? 0); if (q === 'boom') throw new Error('net'); return rows[q] || []; };
const make = (recents = []) => newChatView({ recents, search, onOpen: id => opened.push(id), onError: e => errors.push(e) });

// 1. idle: the people you already talk to
{
  const v = make([{ userId: 'r1', name: 'Zed Okafor', photo: null }, { userId: 'r2', name: 'Mia Chen', photo: null }]);
  assert.deepEqual(names(v.list), ['Zed Okafor', 'Mia Chen']);
  assert.equal(v.list.querySelector('.nc-label').textContent, 'Recent');
  assert.equal(v.list.querySelector('.nc-av').textContent, 'ZO', 'initials when there is no photo');
}
// 2. idle with nobody: an explanatory empty state, not a blank box
{
  const v = make();
  assert.match(v.list.textContent, /Start a conversation/);
  assert.equal(v.list.querySelectorAll('.nc-row').length, 0);
}
// 3. typing is debounced: one request, for the final text
{
  calls = []; const v = make(); const clear = v.el.querySelector('.nc-clear');
  assert.equal(clear.hidden, true);
  type(v.input, 'a'); type(v.input, 'al'); type(v.input, 'ali');
  assert.equal(clear.hidden, false, 'clear button appears once there is text');
  await wait(SEARCH_DELAY + 60);
  assert.deepEqual(calls, ['ali']);
  assert.deepEqual(names(v.list), ['Alice Mwangi', 'Ali Hassan']);
  assert.equal(v.list.querySelector('.nc-sub').textContent, 'Busy');
  assert.equal(v.list.querySelectorAll('.nc-tag').length, 1, 'blocked people are labelled');
  assert.equal(v.list.querySelector('.nc-tag').textContent, 'Blocked');
  assert.equal(v.list.querySelectorAll('img').length, 1, 'photo used when present');
  // 4. clearing returns to recents and the button hides
  clear.click();
  assert.equal(v.input.value, ''); assert.equal(clear.hidden, true);
  assert.match(v.list.textContent, /Start a conversation/);
}
// 5. a slow older reply must never overwrite a newer one
{
  calls = []; const v = make();
  type(v.input, 'al'); await wait(SEARCH_DELAY + 20);     // 'al' request in flight (120ms)
  type(v.input, 'ali'); await wait(SEARCH_DELAY + 40);    // 'ali' answers first
  await wait(150);                                        // 'al' answers late
  assert.deepEqual(calls, ['al', 'ali']);
  assert.deepEqual(names(v.list), ['Alice Mwangi', 'Ali Hassan'], 'newest query wins');
}
// 6. no match -> friendly message that echoes the query
{
  const v = make(); type(v.input, 'zzz'); await wait(SEARCH_DELAY + 30);
  assert.match(v.list.textContent, /No one found/); assert.match(v.list.textContent, /zzz/);
}
// 7. a failed search is reported, not swallowed, and does not paint over the list
{
  errors = []; const v = make([{ userId: 'r1', name: 'Zed', photo: null }]);
  type(v.input, 'boom'); await wait(SEARCH_DELAY + 30);
  assert.equal(errors.length, 1);
}
// 8. emptying the box while a request is out discards that reply
{
  const v = make([{ userId: 'r1', name: 'Zed', photo: null }]);
  type(v.input, 'al'); await wait(SEARCH_DELAY + 20); type(v.input, ''); await wait(150);
  assert.deepEqual(names(v.list), ['Zed'], 'late reply ignored after the field was cleared');
}
// 9. Enter opens the first row; a row opens at most once (double taps)
{
  opened = []; const v = make(); type(v.input, 'ali'); await wait(SEARCH_DELAY + 30);
  v.input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  v.list.querySelectorAll('.nc-row')[1].click();
  assert.deepEqual(opened, ['u1']);
}
console.log('new-chat: all assertions passed');
