// Live view of what an agent (Jojo) is doing on its own machine. It opens by itself when the agent
// shares its screen (the agent-bridge posts a message flagged meta.screen), and shows the newest
// frame the agent uploaded to media/<chat>/_screen/latest.jpg (readable only by chat members).
import { sb } from './db.js';

const CSS = `
.agscr{position:fixed;left:10px;right:10px;max-width:560px;margin:0 auto;top:calc(8px + env(safe-area-inset-top,0px));z-index:9999;
  background:#0b0d12;border:1px solid rgba(255,255,255,.14);border-radius:16px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.5);color:#fff;font:600 13px system-ui,sans-serif}
.agscr-bar{display:flex;align-items:center;gap:8px;padding:8px 10px}
.agscr-dot{width:8px;height:8px;border-radius:50%;background:#34d399;animation:agscr-p 1.4s ease-in-out infinite}
.agscr-st{margin-left:auto;font-weight:500;opacity:.65}
.agscr-x{background:none;border:0;color:inherit;font-size:16px;padding:4px 6px;cursor:pointer}
.agscr-img{display:block;width:100%;max-height:38vh;object-fit:contain;background:#000;min-height:90px}
.agscr.full{inset:0;max-width:none;border-radius:0;margin:0;top:0;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top,0px)}
.agscr.full .agscr-img{max-height:none;flex:1;min-height:0}
.agscr.full.zoom{display:block;overflow:auto}
.agscr.full.zoom .agscr-bar{position:sticky;top:0;left:0;background:#0b0d12}
.agscr.full.zoom .agscr-img{width:1024px;max-width:none}
@keyframes agscr-p{50%{opacity:.3}}`;

let ch = null, box = null, timer = null, shownAt = 0;

export function closeAgentScreen() {
  clearInterval(timer); timer = null;
  box?.remove(); box = null;
}

export function openAgentScreen(chatId) {
  if (box?.dataset.chat === chatId) return;
  closeAgentScreen();
  if (!document.getElementById('agscr-css')) {
    const st = document.createElement('style'); st.id = 'agscr-css'; st.textContent = CSS; document.head.append(st);
  }
  box = document.createElement('div'); box.className = 'agscr'; box.dataset.chat = chatId;
  const bar = document.createElement('div'); bar.className = 'agscr-bar';
  const dot = document.createElement('span'); dot.className = 'agscr-dot';
  const title = document.createElement('span'); title.textContent = "Jojo's screen";
  const state = document.createElement('span'); state.className = 'agscr-st'; state.textContent = 'connecting…';
  const x = document.createElement('button'); x.className = 'agscr-x'; x.setAttribute('aria-label', 'Close'); x.textContent = '✕';
  const img = document.createElement('img'); img.className = 'agscr-img'; img.alt = '';
  bar.append(dot, title, state, x); box.append(bar, img); document.body.append(box);
  x.onclick = closeAgentScreen;
  img.onclick = () => {   // taps go: small → full screen → zoomed (drag to look around) → small
    if (!box) return;
    if (box.classList.contains('zoom')) box.classList.remove('full', 'zoom');
    else box.classList.add(box.classList.contains('full') ? 'zoom' : 'full');
  };

  const path = `${chatId}/_screen/latest.jpg`;
  let url = '', urlAt = 0, busy = false;
  shownAt = Date.now();
  const tick = async () => {
    if (busy || !box) return; busy = true;
    try {
      if (!url || Date.now() - urlAt > 40_000) {
        const { data } = await sb.storage.from('media').createSignedUrl(path, 120);
        url = data?.signedUrl || ''; urlAt = Date.now();
      }
      if (!url) return;
      const next = new Image();
      await new Promise(res => { next.onload = () => { if (box) { img.src = next.src; state.textContent = 'live · tap to enlarge'; } res(); }; next.onerror = res; next.src = `${url}&_=${Date.now()}`; });
    } catch { /* try again next tick */ } finally { busy = false; }
    if (Date.now() - shownAt > 12 * 60_000) closeAgentScreen();   // never stay open forever
  };
  tick(); timer = setInterval(tick, 2000);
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
