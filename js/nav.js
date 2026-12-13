// Back button / back gesture for a single-page app.
//
// The app never changed the URL as you moved around, so to the browser it was
// one page: Back (or the Android back gesture) left STAY altogether and landed
// on whatever you had open before. A real app steps out of one thing at a time
// — viewer → menu → chat → list — and only then leaves.
//
// How it works: every "thing on top" (an open chat, the side panel, a dialog, a
// menu, the photo viewer…) is a *layer*. Opening one pushes a history entry;
// pressing Back pops that entry and calls the layer's close(). When the app
// closes a layer itself (a Close button, Escape, a tap on the scrim) the entry
// is removed again, so history never drifts out of step with what is on screen.
//
//   pushLayer(id, close)   a layer opened. close() runs when Back is pressed;
//                          return false from it to refuse (e.g. mid-call).
//   popLayer(...ids)       the app closed these layers itself.
//
// This file imports nothing on purpose, so any module can use it.

const layers = [];          // bottom → top: { id, close, dead }
const queue = [];           // history operations, run strictly one at a time
let busy = false;           // a history.go() is in flight, waiting for its popstate
let ours = false;           // the popstate we are waiting for is one we caused
let failsafe = 0;

const mark = d => ({ wisp: 1, d });

function pump() {
  while (queue.length && !busy) busy = queue.shift()() === 'wait';
}
function enqueue(op) { queue.push(op); pump(); }
function release() {
  ours = false; busy = false; clearTimeout(failsafe);
  pump();
}
function goBack(n) {
  ours = true;
  failsafe = setTimeout(release, 700);   // never wedge if the browser swallows it
  try { history.go(-n); } catch { release(); return; }
  return 'wait';
}
function push(d) {
  try { history.pushState(mark(d), ''); } catch { /* sandboxed or rate-limited: Back just behaves as before */ }
}

/* Drop dead layers sitting on top (closed by the app while something else was
   above them), and rewind the same number of history entries in one step. */
function trim() {
  let n = 0;
  while (layers.length && layers[layers.length - 1].dead) { layers.pop(); n++; }
  if (n) enqueue(() => goBack(n));
}

export function pushLayer(id, close) {
  const have = layers.find(l => l.id === id && !l.dead);
  if (have) { if (close) have.close = close; return; }
  layers.push({ id, close, dead: false });
  const d = layers.length;
  enqueue(() => { push(d); });
}

export function popLayer(...ids) {
  let any = false;
  for (const id of ids) for (const l of layers) if (l.id === id && !l.dead) { l.dead = true; any = true; }
  if (any) trim();
}

export const hasLayer = id => layers.some(l => l.id === id && !l.dead);

function onPop(e) {
  if (ours) { release(); return; }
  if (!e.state?.wisp) return;            // a #hash link or an entry that isn't ours
  const d = e.state.d | 0;

  // Forward button onto an entry whose layer is long gone: step back to match.
  if (d > layers.length) { enqueue(() => goBack(d - layers.length)); return; }

  // Back: close layers from the top until we are as deep as the entry we landed on.
  while (layers.length > d) {
    const l = layers.pop();
    if (l.dead) continue;
    let veto = false;
    try { veto = l.close?.() === false; } catch (err) { console.error(err); }
    if (veto) {                          // "stay here": put the entry back
      layers.push(l);
      const depth = layers.length;
      enqueue(() => { push(depth); });
      return;
    }
  }
  trim();
}

export function initNav() {
  if (initNav.done) return;
  initNav.done = true;
  try { history.replaceState(mark(0), ''); } catch { /* ignore */ }
  addEventListener('popstate', onPop);
}
