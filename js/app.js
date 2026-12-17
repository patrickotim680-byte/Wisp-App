import { initNav, pushLayer, popLayer } from './nav.js';
import { initDb, sb, rpc } from './db.js';
import { saveEnvLocally, forgetEnvLocally, normalizeUrl, normalizeKey, envError } from './env.js';
import { S } from './state.js';
import { $, $$, h, toast, oops, paintIcons, promptBox, popMenu, setActiveNav, clearToasts, paintRailAvatar } from './util.js';
import { mountAuthUI, loadMe, twoStepGate, gateNeedsPrompt, initIdentity, startPresence } from './auth.js';
import { preloadWallpapers, warmMemberWallpapers, paintBrowserChrome } from './theme.js';
import { prefetchTabs } from './tabdata.js';
import { loadChats, loadFolders, renderChatList, openChat, closeChat, subscribeGlobal, newGroupFlow, newChatSheet, chatPhoto } from './chats.js';
import { localLock, showLock, clearLock } from './lock.js';
import { warmAllCached, clearThreads } from './cache.js';
import { syncChats } from './sync.js';
import { isNetworkError } from './net.js';
import { loadMessages } from './thread.js';
import { warmVendorCache, clearOfflineData } from './offline.js';
import { initOutbox } from './outbox.js';
import { resumePendingUploads } from './upload.js';
import { mountThread } from './thread.js';
import { mountHighlights } from './highlights.js';
import { mountComposer } from './composer.js';
import { mountCalls, setIceServers } from './calls.js';
import { initAgentScreen } from './agent-screen.js';
import { openChatInfo, searchInChat, runSearch, viewPeople, viewCalls, viewSaved, openSide, convMenu, openPhotoViewer, openProfileCard } from './panels.js';
import { openSettings } from './settings.js';
import { registerDevice, askPermission } from './notify.js';

/* iOS only defines window.Notification for web apps installed to the home
   screen — in plain mobile Safari it is absent entirely. Code that feature
   tests ('Notification' in window) was fine, but reading Notification.permission
   to render the notifications row in Settings threw a ReferenceError there,
   which meant tapping the gear on an iPhone did nothing at all: the whole
   panel died before it could open. A stand-in with permission set to
   'unsupported' keeps every existing check honest — nothing is ever granted,
   so nothing tries to show a notification — while letting the UI render. */
if (!('Notification' in window)) {
  class NotificationStub {
    static permission = 'unsupported';
    static requestPermission() { return Promise.resolve('denied'); }
    close() {}
  }
  try { window.Notification = NotificationStub; } catch { /* frozen global, nothing to do */ }
}

const boot = $('#boot');

/* Size the app to what is really visible, so opening the keyboard never leaves
   a blank strip under the composer or the sign-in form. */
(function fitToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = () => {
    if (Math.abs(vv.scale - 1) > 0.01) return; // pinch zoom: leave the layout alone
    document.documentElement.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    if (window.scrollY) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
})();

/* Boot used to be able to hang forever: the splash is a fixed, full-screen
   layer, so anything that threw (or simply never resolved) between main()
   starting and boot.hidden = true left a live app underneath a curtain
   nobody could tap through — no error, no way out, not even a scroll. Every
   exit from boot now goes through hideBoot(), a watchdog covers the "never
   resolves" case, and fatal() always leaves something usable on screen. */
let bootTimer;
function armBoot() {
  clearTimeout(bootTimer);
  bootTimer = setTimeout(() => {
    if (!boot.hidden) fatal(new Error('Still waiting on the network after 20 seconds.'));
  }, 20000);
}
armBoot();
function hideBoot() { clearTimeout(bootTimer); boot.hidden = true; paintBrowserChrome(); }
// The PIN screen needs the splash out of the way; once it is passed, the splash
// goes back up until the app underneath is actually ready.
function showBoot() { boot.hidden = false; paintBrowserChrome(); armBoot(); }

/* The splash lifts when there is something finished to show: the chat list is
   in and the wallpapers are decoded. Never sooner than MIN_SPLASH_MS after the
   page started, so it reads as a launch rather than a flicker. */
const MIN_SPLASH_MS = 700;
async function settleSplash() {
  await preloadWallpapers(1500);
  const wait = MIN_SPLASH_MS - performance.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
}

function fatal(e, note) {
  console.error('STAY could not start', e);
  hideBoot();
  $('#fatal')?.remove();
  document.body.append(h('section', { id: 'fatal', class: 'pane-center' },
    h('div', { class: 'sheet' },
      h('h1', { class: 'display' }, 'STAY could not start'),
      h('p', { class: 'muted' }, note || e?.message || 'Something went wrong on the way in.'),
      h('p', { class: 'hint' }, 'Reconnecting keeps your account and messages — it only clears the connection details stored in this browser.'),
      h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } },
        h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Try again'),
        h('button', {
          class: 'btn', onclick: () => {
            forgetEnvLocally();
            try { sessionStorage.clear(); } catch {}
            location.replace('/');
          },
        }, 'Reset saved connection')))));
}

/* A '#join/<code>' (or '#chat/<id>') on first load is the whole reason a new
   person is here — usually via a link a friend shared. If they don't have an
   account yet, the path is: land here with the hash -> "Create account" ->
   Supabase emails a confirmation link -> tapping it redirects back to
   location.origin (auth.js sets emailRedirectTo to exactly that, on purpose —
   Supabase needs a fixed, allow-listed redirect target). That redirect does
   not, and cannot, carry the original fragment: it's a new URL built by
   Supabase, not a continuation of this tab's history. So the invite was lost
   the instant someone chose "Create account" instead of already having one.
   Capturing it here, before mountAuthUI()/any auth call runs, and re-reading
   it as a fallback in routeHash() closes that gap without touching the
   sign-up flow itself. sessionStorage (not the URL) survives the redirect
   because it's scoped to the browser tab/origin, not the address bar. */
const PENDING_KEY = 'wisp.pendingHash';
(function capturePendingHash() {
  const h = location.hash.slice(1);
  if (h.startsWith('join/') || h.startsWith('chat/')) {
    try { sessionStorage.setItem(PENDING_KEY, h); } catch {}
  }
})();

async function main() {
  initNav();      // Back / back-gesture steps out of chat → list instead of leaving the app
  paintIcons();
  // Fire-and-forget, and deliberately first: this only touches IndexedDB, not
  // the Supabase client, so there's no reason to wait for initDb()'s /api/config
  // round trip to start it. It runs in parallel with every network step below
  // (env, session, profile, folders, chat list) — by the time the chat list can
  // even render, this has almost always already finished, so the very first
  // chat tapped after signing back in is warm too, not just chats switched
  // between mid-session.
  warmAllCached();
  if (localLock()?.hash) { hideBoot(); await showLock(); showBoot(); } // no network needed
  const client = await initDb();
  if (!client) return setupScreen();

  const snap = readSnap();
  if (snap && !navigator.onLine) return startOffline(snap);

  try {
    const r = await fetch('/api/config').then(r => r.ok ? r.json() : null);
    if (r?.iceServers) setIceServers(r.iceServers);
  } catch {}

  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && !S.me) start();
    if (S.me && session?.user?.id && session.user.id !== S.me.id) location.reload();
    if (event === 'SIGNED_OUT') { clearLock(); localStorage.removeItem(SNAP); clearOfflineData(); clearThreads().finally(() => location.reload()); }
  });

  // A dead connection can leave this waiting for a long time.
  const slow = snap && new Promise(r => setTimeout(r, 6000, 'slow'));
  const got = await Promise.race([sb.auth.getSession(), slow].filter(Boolean));
  if (got === 'slow' || (snap && got.error)) return startOffline(snap);
  const { data: { session } } = got;
  mountAuthUI();
  if (!session) { hideBoot(); $('#auth').hidden = false; return; }
  start();
}

const SNAP = 'wisp.snap';
function readSnap() { try { return JSON.parse(localStorage.getItem(SNAP)); } catch { return null; } }
function saveSnap() {
  try { localStorage.setItem(SNAP, JSON.stringify({ me: S.me, settings: S.settings, chats: S.chats, folders: S.folders })); } catch {}
}

/* Saved chat list and cached messages; reloads once the network is back. */
async function startOffline(snap) {
  if (starting) return;
  starting = true;
  Object.assign(S, { me: snap.me, settings: snap.settings, chats: snap.chats, folders: snap.folders });
  $('#auth').hidden = true; $('#app').hidden = false;
  paintRailAvatar(S.me);
  mountThread(); mountHighlights(); mountComposer(); mountCalls(); wireChrome();
  renderChatList();
  initOutbox();
  await settleSplash();
  hideBoot();
  toast('You are offline. Showing saved chats.');
  addEventListener('online', () => location.reload(), { once: true });
  // "Online" with no data never fires that event, so also check quietly.
  const retry = setInterval(async () => {
    if (!navigator.onLine || $('#input')?.value.trim()) return;
    const answer = await Promise.race([sb.auth.getUser().catch(() => null), new Promise(r => setTimeout(r, 5000))]);
    if (answer?.data?.user) { clearInterval(retry); location.reload(); }
  }, 20000);
}

/* Back online: fetch whatever arrived while the connection was gone. */
async function catchUp() {
  try {
    await loadChats();
    if (S.chat) await loadMessages();
    await syncChats();
    saveSnap();
  } catch (e) { if (!isNetworkError(e)) oops(e); }
}

let starting = false;
async function start() {
  // Supabase can emit SIGNED_IN while the first start() is still waiting.
  if (starting) return;
  starting = true;
  try {
    $('#auth').hidden = true;
    // Online on paper but no data getting through: open the saved chats instead.
    const snap = readSnap();
    if (snap) {
      const slow = new Promise(r => setTimeout(r, 8000, null));
      const me = await Promise.race([loadMe(), slow]).catch(e => { if (isNetworkError(e)) return null; throw e; });
      if (!me) { starting = false; return startOffline(snap); }
    } else await loadMe();
    paintRailAvatar(S.me);
    // Only when the PIN screen is really coming: otherwise the splash stays up
    // and lifts once the chat list is ready, below.
    const gated = gateNeedsPrompt();
    if (gated) hideBoot(); // so the boot watchdog can't fire while typing
    if (!await twoStepGate()) return;
    if (gated) showBoot();
    $('#app').hidden = false;

    mountThread(); mountHighlights(); mountComposer(); mountCalls(); wireChrome();
    await loadFolders();
    const chatsP = loadChats();
    // Calls, People and Saved are fetched now, alongside the chat list, so that
    // opening any of them later draws instantly instead of loading.
    const tabsP = prefetchTabs();
    // On a slow line, don't hold the splash forever: after 5s the list shows
    // its skeleton, exactly as it always did.
    await Promise.race([Promise.all([chatsP.catch(() => {}), tabsP]), new Promise(r => setTimeout(r, 5000))]);
    if (!boot.hidden) { await settleSplash(); hideBoot(); }
    warmMemberWallpapers();
    await chatsP;
    saveSnap();
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.me) saveSnap(); });
    subscribeGlobal();
    syncChats().then(saveSnap);
    addEventListener('online', catchUp);
    initAgentScreen();       // opens a live view when an agent such as Jojo shares its screen
    // Resumes any message still sitting in the outbox from before this
    // session existed (a send that failed, or was still queued, when the
    // tab was last closed/killed) — needs a live, signed-in client to
    // actually retry against, so it starts here rather than at the very top
    // of boot alongside warmAllCached().
    initOutbox();
    // Mirrors initOutbox() above, for media instead of text: finishes any
    // upload whose blob survived a tab kill in IndexedDB but never
    // completed, then sends the chat message it was waiting on — see
    // upload.js and media.js/composer.js's `extra` plumbing.
    resumePendingUploads(async ({ msgBase, attachmentMeta, chatId }, path) => {
      const chat = S.chats.find(c => c.chat_id === chatId);
      if (!chat) throw new Error('chat unavailable'); // stays saved for next time
      const { pushMessage } = await import('./composer.js');
      await pushMessage({ ...msgBase, attachment: { ...attachmentMeta, path, thumb: null } }, chat);
    });
    startPresence();
    initIdentity();
    registerDevice();
    askPermission();
    routeHash();
    registerServiceWorker();
    setTimeout(warmVendorCache, 4000); // lets the very first session work offline from the next open
  } catch (e) {
    // Anything thrown before $('#app') was revealed (a failed profile load, a
    // rejected first query) used to leave the splash up with only a toast
    // behind it. If the app is already on screen a toast is the right call;
    // if it isn't, the person needs a way out.
    if ($('#app').hidden) fatal(e);
    else { hideBoot(); oops(e); }
  }
}

function cancelSearch() {
  const q = $('#q');
  q.value = '';
  popLayer('search');
  runSearch('');
  $('#btn-search-cancel').classList.remove('is-shown');
  q.blur();
}

/* One tab bar, one job per tab. The avatar button that used to sit at the far
   end opened the very same Settings panel as the gear beside it — two controls
   for one destination. Your profile now lives at the top of Settings, which is
   where people already look for it. */
async function goto(nav) {
  clearToasts();
  setActiveNav(nav);
  if (nav === 'settings') return openSettings();
  S.view = nav;
  // People / Calls / Saved sit one step above Chats: Back returns to Chats.
  nav === 'chats' ? popLayer('tab') : pushLayer('tab', () => { goto('chats').catch(oops); });
  popLayer('search');
  $('#q').value = '';
  $('#btn-search-cancel').classList.remove('is-shown');
  openSide(null);
  if (nav === 'chats') { $('#list-title').textContent = 'STAY Chat'; await loadFolders(); renderChatList(); }
  if (nav === 'people') await viewPeople();
  if (nav === 'calls') await viewCalls();
  if (nav === 'saved') await viewSaved();
}

function wireChrome() {
  $$('.rail-btn[data-nav]').forEach(btn => btn.onclick = async () => {
    // Every one of these can touch the network, and an unhandled rejection in
    // a tab handler is a tab that silently does nothing when tapped.
    try { await goto(btn.dataset.nav); } catch (e) { oops(e); }
  });

  $('#btn-new-group').onclick = e => popMenu([
    { label: 'New group', icon: 'm-group-add', onclick: () => newGroupFlow('group') },
    { label: 'New broadcast list', icon: 'm-broadcast', onclick: () => newGroupFlow('broadcast') },
    { label: 'Join with an invite link', icon: 'm-link', onclick: async () => {
      const code = await promptBox('Join with invite', { label: 'Invite code or link', ok: 'Join' });
      if (!code) return;
      const id = await rpc('join_via_invite', { p_code: inviteCode(code) });
      await loadChats(); openChat(id);
    } },
    { sep: true },
  ], { anchor: e.currentTarget, title: 'Start something' });

  $('#btn-new-chat').onclick = newChatSheet;

  $('#q').oninput = e => {
    e.target.value ? pushLayer('search', cancelSearch) : popLayer('search');
    runSearch(e.target.value);
    $('#btn-search-cancel').classList.toggle('is-shown', e.target.value.length > 0);
  };
  $('#q').addEventListener('focus', () => {
    if ($('#q').value) $('#btn-search-cancel').classList.add('is-shown');
  });
  $('#q').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); cancelSearch(); }
  });
  $('#btn-search-cancel').onclick = cancelSearch;
  // Previously this only toggled the CSS class, so the panel looked closed
  // but S.chat/S.msgs and the realtime subscription stayed pointed at that
  // chat — closeChat() does the full teardown instead.
  $('#btn-back').onclick = closeChat;
  $('#conv-id').onclick = openChatInfo;
  $('#btn-conv-more').onclick = convMenu;
  // The portrait in the header is now the way into a photo and a profile,
  // which is what tapping a face is supposed to do everywhere else.
  $('#btn-conv-photo').onclick = () => {
    const c = S.chat;
    if (!c) return;
    if (c.type === 'dm' && c.other_id) return openProfileCard(c.other_id);
    const photo = chatPhoto(c);
    photo ? openPhotoViewer(photo, c.name || '') : openChatInfo();
  };

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#modal').open) { if (!$('#side').hidden) openSide(null); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); $('#q').focus(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'f' && S.chat) { e.preventDefault(); searchInChat(); }
  });
  addEventListener('hashchange', routeHash);
}

/* Invite links get handled after a trip through the outside world — pasted
   into a chat app, previewed, shortened, re-encoded, occasionally truncated.
   decodeURIComponent() throws URIError ("URI malformed") on a percent escape
   that lost a character on the way, which is how sharing a link ended in an
   error toast for whoever had just signed up. A code that survived intact is
   decoded as before; one that didn't is passed through raw so the server gets
   the chance to accept or reject it on its own terms.

   Codes come from encode(gen_random_bytes(9),'base64') in Postgres — standard
   base64, not base64url — so the alphabet includes '+' and '/', and roughly
   one code in five contains at least one '/'. inviteCode() used to run
   split('/').filter(Boolean).pop() on every input, which treats that '/' as a
   path separator and silently keeps only whatever followed the last one —
   the join then fails server-side (exact string match in join_via_invite)
   with no clue why. A bare code is a single opaque token with no '/'-delimited
   structure of its own, so it's only safe to peel off a path segment when the
   input actually contains one — i.e. it's a URL or a '#join/…' hash, not a
   code someone typed or pasted directly. */
const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const inviteCode = raw => {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  s = s.split('#').pop();               // full link pasted -> keep what's after the hash
  if (s.startsWith('join/')) s = s.slice(5);   // '#join/<code>' marker -> drop the marker only
  return safeDecode(s);
};

async function routeHash() {
  let hash = location.hash.slice(1);
  if (!hash) {
    try { hash = sessionStorage.getItem(PENDING_KEY) || ''; } catch {}
  }
  try { sessionStorage.removeItem(PENDING_KEY); } catch {}
  if (hash.startsWith('join/')) {
    try {
      const id = await rpc('join_via_invite', { p_code: inviteCode(hash) });
      history.replaceState(history.state, '', '/');
      await loadChats(); openChat(id);
      toast('Joined the group');
    } catch (e) { oops(e); }
  }
  if (hash.startsWith('chat/')) { history.replaceState(history.state, '', '/'); openChat(hash.slice(5)); }
}

function setupScreen() {
  hideBoot();
  const sec = $('#setup');
  sec.hidden = false;
  const why = envError();
  if (why) {
    const note = sec.querySelector('.muted');
    if (note) note.textContent = `${why} Paste the project URL and anon key again, or set them in Vercel.`;
  }
  $('#setup-save').onclick = () => {
    const url = normalizeUrl($('#setup-url').value);
    const key = normalizeKey($('#setup-key').value);
    if (!url) return toast('That project URL is not usable — it should read like https://abcd1234.supabase.co', true);
    if (!key) return toast('The anon key is missing.', true);
    try { saveEnvLocally(url, key); } catch (e) { return oops(e); }
    location.reload();
  };
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

main().catch(e => fatal(e));
