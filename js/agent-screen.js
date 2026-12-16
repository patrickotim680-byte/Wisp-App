// Live view of what an agent (Jojo) is doing on its own machine, in a floating window: drag to move, pinch or
// pull the corner to resize, tap for full screen (pinch or double-tap to zoom there). It opens when the agent
// shares its screen, or when that message is tapped. Pictures come straight from the agent's server, which
// answers each request as soon as the screen changes; the agent-bridge function hands out the address.
import { sb } from './db.js';
import { pushLayer, popLayer } from './nav.js';

const KEY = 'stay-agent-screen', IDLE_MS = 15 * 60_000;
const CSS = `
.agscr{position:fixed;z-index:9999;display:flex;flex-direction:column;background:#0b0d12;border:1px solid rgba(255,255,255,.14);border-radius:16px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.5);color:#fff;font:600 13px system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none;cursor:move}
.agscr-bar{display:flex;align-items:center;gap:6px;padding:4px 4px 4px 10px;white-space:nowrap}
.agscr-dot{flex:none;width:8px;height:8px;border-radius:50%;background:#34d399;animation:agscr-p 1.4s ease-in-out infinite}
.agscr-title,.agscr-st{overflow:hidden;text-overflow:ellipsis;min-width:0}
.agscr-st{margin-left:auto;font-weight:500;opacity:.65}
.agscr-b{flex:none;background:none;border:0;color:inherit;font-size:16px;padding:4px 6px;cursor:pointer}
.agscr-view{position:relative;overflow:hidden;background:#000;aspect-ratio:4/3}
.agscr-img{display:block;width:100%;height:100%;object-fit:contain;transform-origin:0 0}
.agscr-grip{position:absolute;right:0;bottom:0;width:36px;height:36px;cursor:nwse-resize;filter:drop-shadow(0 0 2px #000);background:linear-gradient(135deg,transparent 62%,#fff 62% 68%,transparent 68% 76%,#fff 76% 82%,transparent 82%)}
.agscr.full{left:0!important;top:0!important;right:0;bottom:0;width:auto!important;border:0;border-radius:0;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px);cursor:default}
.agscr.full .agscr-view{flex:1;min-height:0;aspect-ratio:auto!important}
.agscr.full .agscr-grip{display:none}
@keyframes agscr-p{50%{opacity:.3}}`;

let ch = null, win = null;
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const el = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });

export function closeAgentScreen() {
  const w = win;
  if (!w) return;
  win = null;
  w.aborts.forEach(a => a.abort());
  removeEventListener('resize', w.onResize);
  popLayer('agscr-full');
  w.box.remove();
}

export function openAgentScreen(chatId) {
  if (win?.chat === chatId) { win.link = null; win.touched = Date.now(); return; }
  closeAgentScreen();
  if (!document.getElementById('agscr-css')) document.head.append(Object.assign(el('style', '', CSS), { id: 'agscr-css' }));

  const box = el('div', 'agscr'), bar = el('div', 'agscr-bar'), state = el('span', 'agscr-st', 'connecting…');
  const big = el('button', 'agscr-b', '⛶'), x = el('button', 'agscr-b', '✕');
  const view = el('div', 'agscr-view'), img = el('canvas', 'agscr-img'), grip = el('div', 'agscr-grip');
  big.setAttribute('aria-label', 'Full screen'); x.setAttribute('aria-label', 'Close');
  bar.append(el('span', 'agscr-dot'), el('span', 'agscr-title', "Jojo's screen"), state, big, x);
  view.append(img, grip); box.append(bar, view); document.body.append(box);
  const w = win = { chat: chatId, box, link: null, seq: 0, aborts: new Set(), touched: Date.now() };

  let geo = { w: Math.min(innerWidth - 20, 420), x: null, y: 76 };
  try { geo = { ...geo, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* first time */ }
  let ratio = 0.75, full = false, zoom = { s: 1, x: 0, y: 0 };

  const place = () => {                         // keep the whole window on screen
    const most = Math.min(innerWidth - 8, (innerHeight - bar.offsetHeight - 12) / ratio);
    geo.w = clamp(geo.w, Math.min(170, most), most);
    box.style.width = `${geo.w}px`;
    geo.x = clamp(geo.x ?? (innerWidth - geo.w) / 2, 4, innerWidth - geo.w - 4);
    geo.y = clamp(geo.y, 4, Math.max(4, innerHeight - box.offsetHeight - 4));
    box.style.left = `${geo.x}px`; box.style.top = `${geo.y}px`;
  };
  // Zoom by k around the point `from`, moving it to `to` (full screen only).
  const zoomBy = (k, from, to = from) => {
    const r = view.getBoundingClientRect(), s = clamp(zoom.s * k, 1, 6), f = s / zoom.s;
    const pw = Math.min(r.width, r.height / ratio), ph = pw * ratio;
    const fit = (v, size, pic) => pic * s <= size ? (size - size * s) / 2 : clamp(v, size - s * (size + pic) / 2, -s * (size - pic) / 2);
    zoom = {
      s,
      x: fit(to.x - r.left - (from.x - r.left - zoom.x) * f, r.width, pw),
      y: fit(to.y - r.top - (from.y - r.top - zoom.y) * f, r.height, ph),
    };
    img.style.transform = s === 1 ? '' : `translate(${zoom.x}px,${zoom.y}px) scale(${s})`;
  };
  const setFull = on => {
    full = on; box.classList.toggle('full', on);
    zoom = { s: 1, x: 0, y: 0 }; img.style.transform = '';
    if (on) pushLayer('agscr-full', () => setFull(false));   // Back leaves full screen
    else { popLayer('agscr-full'); place(); }
  };
  x.onclick = closeAgentScreen;
  big.onclick = () => setFull(!full);
  w.onResize = () => { if (full) setFull(true); else place(); };
  addEventListener('resize', w.onResize);

  const pts = new Map();
  let travel = 0, sizing = false, lastTap = 0;
  const middle = () => {
    const [a, b = a] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  box.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    box.setPointerCapture(e.pointerId);
    if (!pts.size) { travel = 0; sizing = e.target === grip; } else travel = 99;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  box.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    const a = middle();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const b = middle(), dx = b.x - a.x, dy = b.y - a.y, k = a.d && b.d ? b.d / a.d : 1;
    travel += Math.abs(dx) + Math.abs(dy);
    if (full) return zoomBy(k, a, b);
    if (sizing && pts.size === 1) geo.w += Math.abs(dx) > Math.abs(dy) ? dx : dy / ratio;
    else { geo.x = b.x - (a.x - geo.x) * k; geo.y = b.y - (a.y - geo.y) * k; geo.w *= k; }
    place();
  });
  const up = e => {
    if (!pts.delete(e.pointerId) || pts.size) return;
    w.touched = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(geo)); } catch { /* private mode */ }
    if (e.type === 'pointercancel' || travel > 8 || sizing) return;
    const at = { x: e.clientX, y: e.clientY };
    if (!full) setFull(true);
    else if (Date.now() - lastTap < 300) zoomBy(zoom.s > 1 ? 1 / zoom.s : 2.5, at);
    lastTap = Date.now();
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);

  const show = async (blob, seq) => {
    w.seq = seq;
    const pic = await createImageBitmap(blob);
    if (win === w && w.seq === seq) {
      if (img.width !== pic.width || img.height !== pic.height) {
        img.width = pic.width; img.height = pic.height; ratio = pic.height / pic.width;
        view.style.aspectRatio = `${pic.width}/${pic.height}`;
        if (!full) place();
      }
      img.getContext('2d').drawImage(pic, 0, 0);
      state.textContent = 'live';
    }
    pic.close();
  };
  const session = async () => {
    const { data, error } = await sb.functions.invoke('agent-bridge', { body: { action: 'screen_session', chat_id: chatId } });
    if (error) {
      let msg;
      try { msg = (await error.context.json()).error; } catch { /* keep default */ }
      throw new Error(msg === 'unauthorized' ? 'redeploy agent-bridge' : msg || "can't reach Jojo");
    }
    if (!data?.url) throw new Error('redeploy agent-bridge');
    w.seq = 0;
    return data;
  };
  const pull = async () => {
    while (win === w) {
      if (Date.now() - w.touched > IDLE_MS) return closeAgentScreen();   // never stay open forever
      if (document.hidden) { await wait(500); continue; }               // no data used in the background
      const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 20_000);
      w.aborts.add(stop);
      const link = w.link ||= session();
      try {
        const { url, token } = await link;
        if (win !== w) return;
        const r = await fetch(url, { method: 'POST', body: token, signal: stop.signal });
        if (r.status === 410) return closeAgentScreen();                // Jojo ended the view
        if (r.status === 401) { if (w.link === link) w.link = null; await wait(1000); continue; }
        if (r.status === 204) continue;
        if (!r.ok) throw new Error(`Jojo's server: ${r.status}`);
        const seq = Number(r.headers.get('x-seq')), blob = await r.blob();
        if (seq > w.seq) await show(blob, seq);
      } catch (e) {
        if (win !== w) return;
        state.textContent = e.name === 'AbortError' || e.name === 'TypeError' ? 'reconnecting…' : e.message;
        if (w.link === link) w.link = null;
        await wait(2000);
      } finally { clearTimeout(timer); w.aborts.delete(stop); }
    }
  };
  // Smooth path: one open connection, frames pushed as [4-byte length][JPEG]. Needs the updated agent server;
  // if it can't stream, fall back to asking for one picture at a time.
  let bad = 0;
  const live = async () => {
    while (win === w) {
      if (Date.now() - w.touched > IDLE_MS) return closeAgentScreen();
      if (document.hidden) { await wait(500); continue; }
      const stop = new AbortController();
      w.aborts.add(stop);
      const link = w.link ||= session();
      let dog;
      const arm = () => { clearTimeout(dog); dog = setTimeout(() => stop.abort(), 15_000); };   // server beats every 4 s
      try {
        const { url, token } = await link;
        if (win !== w) return;
        arm();
        const r = await fetch(url, { method: 'POST', body: `s:${token}`, signal: stop.signal });
        if (r.status === 410) return closeAgentScreen();
        if (r.status === 401) { if (w.link === link) w.link = null; if (++bad > 2) return false; await wait(1000); continue; }
        if (r.status >= 500 || r.status === 429) throw new Error('reconnecting…');
        if (!r.ok || !r.body) return false;
        const rd = r.body.getReader();
        let buf = new Uint8Array(0), latest = null, busy = false;
        const paint = async () => {
          if (busy) return;
          busy = true;
          while (latest) { const b = latest; latest = null; await show(new Blob([b], { type: 'image/jpeg' }), ++w.seq).catch(() => {}); }
          busy = false;
        };
        for (;;) {
          const { done, value } = await rd.read();
          if (done || win !== w) break;
          arm(); bad = 0;
          if (document.hidden || Date.now() - w.touched > IDLE_MS) { stop.abort(); break; }
          const joined = new Uint8Array(buf.length + value.length);
          joined.set(buf); joined.set(value, buf.length); buf = joined;
          for (;;) {
            if (buf.length < 4) break;
            const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0);
            if (buf.length < 4 + n) break;
            if (n) latest = buf.slice(4, 4 + n);              // keep only the newest; older ones are skipped
            buf = buf.subarray(4 + n);
          }
          paint();
        }
        await wait(300);
      } catch (e) {
        if (win !== w) return;
        state.textContent = e.name === 'AbortError' || e.name === 'TypeError' ? 'reconnecting…' : e.message;
        if (w.link === link) w.link = null;
        await wait(2000);
      } finally { clearTimeout(dog); w.aborts.delete(stop); }
    }
  };
  place();
  live().then(ok => { if (ok === false && win === w) { pull(); pull(); } });
}

/** Call once when signed in. Opens the viewer when an agent in one of my chats shares its screen. */
export function initAgentScreen() {
  if (ch) return;
  try {
    ch = sb.channel('agent-screen').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => {
      const m = p.new;
      if (m?.meta?.agent && m.meta.screen && Date.now() - Date.parse(m.created_at) < 60_000) openAgentScreen(m.chat_id);
    }).subscribe();
  } catch { ch = null; }
}
