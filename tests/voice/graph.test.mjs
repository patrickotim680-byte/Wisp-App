// Regression test for voice-dsp.js graph building, using minimal Web Audio mocks.
// Reproduces the bug where the AudioWorklet module was loaded once, for the
// first AudioContext only, so every later recording fell back to the raw mic.
//
//   node tests/voice/graph.test.mjs            (tests ../../js)
//   JS_DIR=/path/to/js node tests/voice/graph.test.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.resolve(process.env.JS_DIR || path.join(here, '../../js'));

const param = () => ({ value: 0 });
class Node_ {
  connect(n) { return n; }
  disconnect() {}
}
class Biquad extends Node_ { constructor() { super(); this.frequency = param(); this.Q = param(); this.gain = param(); } }
class Ctx {
  constructor() {
    this.state = 'suspended';
    this.modules = new Set();                // processors registered in THIS context's worklet scope
    this.audioWorklet = { addModule: async () => { this.modules.add('loaded'); } };
    Ctx.created.push(this);
  }
  async resume() { this.state = 'running'; }
  close() { this.closed = true; }
  createMediaStreamSource() { return new Node_(); }
  createBiquadFilter() { return new Biquad(); }
  createDynamicsCompressor() { const n = new Node_(); for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = param(); return n; }
  createMediaStreamDestination() { const n = new Node_(); n.stream = { id: 'processed' }; return n; }
}
Ctx.created = [];
class WorkletNode extends Node_ {
  constructor(ctx) {
    super();
    // real browsers throw InvalidStateError if the module was never added to THIS context
    if (!ctx.modules.has('loaded')) throw new Error('InvalidStateError: processor not registered in this AudioContext');
  }
}
globalThis.AudioContext = Ctx;
globalThis.AudioWorkletNode = WorkletNode;

const { buildVoiceGraph } = await import(pathToFileURL(path.join(jsDir, 'voice-dsp.js')).href);

let failed = 0;
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + name); if (!cond) failed++; };

const mic = () => ({ id: 'mic', getAudioTracks: () => [{ applyConstraints: async () => {} }] });

for (const profile of ['isolator', 'studio']) {
  for (const n of [1, 2, 3]) {
    const m = mic();
    const g = await buildVoiceGraph(m, profile);
    check(`${profile}: recording #${n} is actually processed (not raw mic)`, g.processedStream !== m);
    g.cleanup();
  }
}

const g = await buildVoiceGraph(mic(), 'isolator');
check('context is running (not left suspended)', Ctx.created.at(-1).state === 'running');
g.cleanup();

const m = mic();
const clean = await buildVoiceGraph(m, 'clean');
check('clean profile passes the mic through untouched', clean.processedStream === m && clean.context === null);

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall graph checks passed');
