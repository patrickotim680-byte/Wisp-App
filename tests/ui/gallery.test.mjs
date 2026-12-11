// Pure logic from js/gallery.js: month grouping and the "39 Photos, 4 Videos" line.
// The DOM side (grid, viewer, paging) is exercised in a real browser; see the
// harness in the review notes. util.js has no imports but registers a global
// keydown listener when it loads, hence the small shim below.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.addEventListener = window.addEventListener.bind(window);

const { groupByMonth, countLine, isVisual } = await import('../../js/gallery.js');

const at = (y, m, d) => new Date(y, m, d, 12).toISOString();
const rows = [
  { id: 1, kind: 'image', created_at: at(2026, 11, 9) },
  { id: 2, kind: 'video', created_at: at(2026, 11, 2) },
  { id: 3, kind: 'image', created_at: at(2026, 10, 30) },
  { id: 4, kind: 'image', created_at: at(2025, 10, 3) },
  { id: 5, kind: 'document', created_at: at(2025, 10, 1) },
];

const groups = groupByMonth(rows);
assert.equal(groups.length, 3, 'three distinct months');
assert.deepEqual(groups.map(g => g.items.length), [2, 1, 2]);
assert.ok(!/\d{4}/.test(groups[0].label), 'the current year is left off the heading');
assert.match(groups[2].label, /2025/, 'earlier years carry the year');
assert.deepEqual(groupByMonth([]), []);

assert.equal(countLine(rows), '3 Photos, 1 Video, 1 File');
assert.equal(countLine(rows.slice(0, 1)), '1 Photo');
assert.equal(countLine([]), '');
assert.ok(isVisual(rows[0]) && isVisual(rows[1]) && !isVisual(rows[4]));

console.log('gallery: ok');
