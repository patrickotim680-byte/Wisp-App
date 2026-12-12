// Physics behind the media viewer's gestures (js/spring.js). Pure maths plus a
// rAF loop, so a fake frame clock drives it here.
import assert from 'node:assert/strict';
import { spring, step, dampingRatio, SPRINGS } from '../../js/spring.js';

/** Run a spring on a fake 60fps clock; returns every value it reported. */
async function run(cfg) {
  let t = 0, cb = null;
  const seen = [];
  const s = spring(cfg, v => seen.push(v), {
    raf: f => { cb = f; return 1; }, caf: () => { cb = null; }, now: () => t,
  });
  for (let i = 0; i < 600 && cb; i++) { t += 1000 / 60; const f = cb; cb = null; f(t); }
  return { seen, finished: await Promise.race([s.finished, Promise.resolve('running')]) };
}

// Always comes to rest exactly on the target.
for (const [name, cfg] of Object.entries(SPRINGS)) {
  const { seen, finished } = await run({ from: 0, to: 1, ...cfg });
  assert.equal(finished, true, `${name} settles`);
  assert.equal(seen.at(-1), 1, `${name} ends exactly on target`);
}

// Page-turn spring is (almost) critically damped: no visible bounce past the page.
assert.ok(dampingRatio(SPRINGS.glide) > 0.9, 'glide does not bounce');
{
  const { seen } = await run({ from: 0, to: 1, ...SPRINGS.glide });
  assert.ok(Math.max(...seen) < 1.01, 'glide overshoots by under 1%');
}
// Snap-back is deliberately a little underdamped: it overshoots once, faintly.
{
  const r = dampingRatio(SPRINGS.settle);
  assert.ok(r < 1 && r > 0.6, 'settle is gently underdamped');
  const { seen } = await run({ from: 0, to: 1, ...SPRINGS.settle });
  const peak = Math.max(...seen);
  assert.ok(peak > 1 && peak < 1.08, `settle overshoots a little (${peak.toFixed(3)})`);
}

// A release velocity carries on: a flick travels further, sooner, than a drop.
{
  const slow = await run({ from: 0, to: 1, velocity: 0, ...SPRINGS.glide });
  const flick = await run({ from: 0, to: 1, velocity: 6, ...SPRINGS.glide });
  const at = (r, i) => r.seen[Math.min(i, r.seen.length - 1)];
  assert.ok(at(flick, 1) > at(slow, 1) * 2, 'initial velocity is honoured');
  // and a velocity pointing away first moves away, then returns (grabbing and throwing back)
  const back = await run({ from: 0, to: 1, velocity: -4, ...SPRINGS.glide });
  assert.ok(Math.min(...back.seen) < 0, 'moves against the target first');
  assert.equal(back.seen.at(-1), 1);
}

// stop() freezes it where it is and reports that it did not finish.
{
  let t = 0, cb = null, last = null;
  const s = spring({ from: 0, to: 1, ...SPRINGS.glide }, v => { last = v; },
    { raf: f => { cb = f; return 1; }, caf: () => {}, now: () => t });
  for (let i = 0; i < 5; i++) { t += 16.7; const f = cb; cb = null; f(t); }
  const frozen = last;
  s.stop();
  assert.equal(await s.finished, false);
  if (cb) { t += 16.7; cb(t); }
  assert.equal(last, frozen, 'no updates after stop');
}

// A long pause between frames (backgrounded tab) must not teleport the spring.
{
  let t = 0, cb = null; const seen = [];
  spring({ from: 0, to: 1, ...SPRINGS.glide }, v => seen.push(v), { raf: f => { cb = f; return 1; }, caf: () => {}, now: () => t });
  t += 5000; const f = cb; cb = null; f(t);
  assert.ok(seen[0] < 0.5, 'a 5s gap is clamped to one short frame');
}

// Integration is stable: the same spring gives the same answer at any step.
{
  let a = [0, 0], b = [0, 0];
  for (let i = 0; i < 240; i++) a = step(a[0], a[1], 1, 200, 26, 1 / 240);
  for (let i = 0; i < 480; i++) b = step(b[0], b[1], 1, 200, 26, 1 / 480);
  assert.ok(Math.abs(a[0] - b[0]) < 0.01, 'timestep-independent');
}

console.log('spring: ok');
