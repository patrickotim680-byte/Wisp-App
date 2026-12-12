/* Damped-spring physics for gestures.

   CSS transitions can't be interrupted by a finger and hand their velocity on,
   which is what makes a thing feel like an object instead of an animation. A
   spring can: start it from wherever the finger let go, with the speed the
   finger had, and it carries on from there.

   One value, one spring, unit mass. The caller maps the number onto whatever it
   likes (a page index, a 0→1 progress between two poses). Pure maths plus a
   rAF loop, so it is unit-tested in node (tests/ui/spring.test.mjs). */

/* stiffness / damping, unit mass. damping ratio = c / (2·√k):
   glide   ≈ 0.95  paging between photos: no visible bounce, long smooth tail
   settle  ≈ 0.75  snapping back after a cancelled drag: one faint overshoot
   flight  ≈ 0.78  the shared-element expansion: lands with a soft settle */
export const SPRINGS = {
  glide: { stiffness: 190, damping: 26 },
  settle: { stiffness: 300, damping: 26 },
  flight: { stiffness: 240, damping: 24 },
};

const STEP = 1 / 240;   // fixed physics step: stable at any frame rate
const MAX_FRAME = 1 / 15; // a backgrounded tab must not fast-forward the spring

/** One semi-implicit Euler step. Returns [position, velocity]. */
export function step(x, v, to, stiffness, damping, dt = STEP) {
  const a = -stiffness * (x - to) - damping * v;
  const nv = v + a * dt;
  return [x + nv * dt, nv];
}

/** Damping ratio: <1 overshoots, 1 is critical, >1 creeps in. */
export const dampingRatio = ({ stiffness, damping }) => damping / (2 * Math.sqrt(stiffness));

/**
 * Animate `from` → `to`, calling onUpdate(value) every frame.
 * @returns {{finished: Promise<boolean>, stop(): void}} finished resolves true
 *   when the spring came to rest, false when stop() cut it short.
 */
export function spring(
  { from = 0, to = 1, velocity = 0, stiffness = 200, damping = 26, restDelta = 0.001, restSpeed = 0.01 },
  onUpdate,
  { raf = globalThis.requestAnimationFrame?.bind(globalThis), caf = globalThis.cancelAnimationFrame?.bind(globalThis), now = () => performance.now() } = {},
) {
  let x = from, v = velocity, id = 0, last = 0, acc = 0, done = false, settle;
  const finished = new Promise(res => { settle = res; });

  const end = rested => {
    if (done) return;
    done = true;
    if (id) caf?.(id);
    settle(rested);
  };

  const frame = t => {
    if (done) return;
    const dt = Math.min(MAX_FRAME, Math.max(0, (t - last) / 1000));
    last = t;
    acc += dt;
    while (acc >= STEP) { [x, v] = step(x, v, to, stiffness, damping); acc -= STEP; }
    if (Math.abs(v) < restSpeed && Math.abs(x - to) < restDelta) {
      onUpdate(to);
      end(true);
      return;
    }
    onUpdate(x);
    id = raf(frame);
  };

  if (!raf) { onUpdate(to); end(true); return { finished, stop() {} }; }
  last = now();
  id = raf(frame);
  return { finished, stop: () => end(false) };
}
