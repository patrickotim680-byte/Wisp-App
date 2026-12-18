import assert from 'node:assert/strict';
import { lensPos } from '../../js/nav-scrub.js';

// 5 tabs in a 412px bar at x=10 → 6px padding, 80px cells.
const at = x => lensPos(x, 10, 412, 5);
assert.equal(at(0), 0, 'left of the bar clamps to the first tab');
assert.equal(at(999), 4, 'right of the bar clamps to the last tab');
assert.equal(Math.round(at(10 + 6 + 40)), 0, 'centre of cell 0');
assert.equal(Math.round(at(10 + 6 + 80 * 2 + 40)), 2, 'centre of cell 2');
assert.ok(Math.abs(at(10 + 6 + 80 * 3) - 2.5) < 1e-9, 'a cell edge sits halfway between two tabs');
console.log('nav-scrub: all assertions passed');
