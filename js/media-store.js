// Device-local copy of chat media (photos, video posters, voice notes,
// documents) so they open and play with no connection, like WhatsApp.
//
// Bytes live in the Cache API under a private cache name; a small size/last-
// used index in localStorage drives least-recently-used trimming. Everything
// here is best effort: any failure (quota, private mode, no Cache API) just
// means the file is streamed from its signed URL as before.
import { isSlowNetwork } from './net.js';

const CACHE = 'stay-media';
const IDX = 'stay.media.idx';
const MAX_TOTAL = 400 * 1048576;                       // whole store
const MAX_FILE = 30 * 1048576, MAX_FILE_SLOW = 2 * 1048576;

const opened = new Map();   // key -> Promise<objectURL|null>
const busy = new Map();     // key -> Promise (download in flight)
let idx = null, timer = 0, active = 0;
const waiters = [];

const keyOf = (bucket, path) => `${bucket}/${path}`;
const reqOf = key => new Request(`${location.origin}/__media/${encodeURIComponent(key)}`);
const store = () => ('caches' in self ? caches.open(CACHE) : Promise.resolve(null));

function index() {
  if (idx) return idx;
  try { idx = JSON.parse(localStorage.getItem(IDX)) || {}; } catch { idx = {}; }
  return idx;
}
function saveIndex() {
  clearTimeout(timer);
  timer = setTimeout(() => { try { localStorage.setItem(IDX, JSON.stringify(index())); } catch { /* full */ } }, 1500);
}
const touch = key => { const e = index()[key]; if (e) { e[1] = Date.now(); saveIndex(); } };

// At most 3 background downloads at once, so opening a long chat never
// starves the thing the person actually tapped.
async function gate() { while (active >= 3) await new Promise(r => waiters.push(r)); active++; }
function free() { active--; waiters.shift()?.(); }

/** Object URL for a saved file, or null if this device doesn't have it. */
export function getLocalMedia(bucket, path) {
  const key = keyOf(bucket, path);
  if (opened.has(key)) { touch(key); return opened.get(key); }
  if (!index()[key]) return Promise.resolve(null);
  const p = (async () => {
    try {
      const c = await store();
      const res = c && await c.match(reqOf(key));
      if (!res) { delete index()[key]; saveIndex(); return null; }   // index drifted: heal it
      touch(key);
      return URL.createObjectURL(await res.blob());
    } catch { return null; }
  })();
  opened.set(key, p);
  p.then(u => { if (!u) opened.delete(key); });
  return p;
}

async function put(key, blob, mime) {
  const c = await store();
  if (!c) return;
  await c.put(reqOf(key), new Response(blob, { headers: { 'content-type': blob.type || mime || 'application/octet-stream' } }));
  index()[key] = [blob.size, Date.now()];
  saveIndex();
  await trim();
}

async function trim() {
  const ix = index();
  let total = Object.values(ix).reduce((n, v) => n + (v[0] || 0), 0);
  if (total <= MAX_TOTAL) return;
  const c = await store();
  for (const [k, v] of Object.entries(ix).sort((a, b) => a[1][1] - b[1][1])) {
    if (total <= MAX_TOTAL * 0.9) break;
    try { await c.delete(reqOf(k)); } catch { /* ignore */ }
    delete ix[k]; opened.delete(k); total -= v[0] || 0;
  }
  saveIndex();
}

/** Downloads `url` into the store (no-op if already there, too big, or in flight). */
export function keepMedia(bucket, path, url, { size = 0, mime = '' } = {}) {
  const key = keyOf(bucket, path);
  if (index()[key]) return Promise.resolve();
  if (busy.has(key)) return busy.get(key);
  const limit = isSlowNetwork() ? MAX_FILE_SLOW : MAX_FILE;
  if (size > limit) return Promise.resolve();
  const p = (async () => {
    await gate();
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      if ((Number(res.headers.get('content-length')) || 0) > limit) { res.body?.cancel?.(); return; }
      const blob = await res.blob();
      if (blob.size <= limit) await put(key, blob, mime);
    } catch { /* offline, quota or CORS: the signed URL still works while online */ }
    finally { free(); busy.delete(key); }
  })();
  busy.set(key, p);
  return p;
}

/** Saves bytes we already hold (what the sender just uploaded). */
export function seedMedia(bucket, path, blob, mime) {
  if (!blob || !path || blob.size > MAX_FILE) return Promise.resolve();
  return put(keyOf(bucket, path), blob, mime).catch(() => {});
}

/** Sign-out: nothing from this account stays behind. */
export async function clearMediaCache() {
  opened.clear(); idx = {};
  try { localStorage.removeItem(IDX); } catch { /* ignore */ }
  try { await caches.delete(CACHE); } catch { /* ignore */ }
}
