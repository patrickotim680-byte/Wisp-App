// Shows notifications for pushes delivered by the push-notify Edge Function,
// and precaches the app shell so opening STAY again — which on a real 2G
// connection can otherwise mean a dozen-odd round trips (index.html, 3
// stylesheets, 20-ish JS modules, icons) before a single pixel of a chat you
// already have paints — costs close to nothing: the shell comes straight out
// of this cache, and the only thing that still has to cross a slow radio is
// the data itself (messages, the chat list). That's the main lever available
// to a browser-based PWA for getting data use and startup time closer to a
// native app's, which never re-downloads its own UI on every open.
//
// There's no build step and no hashed filenames in this project (see
// README), so this can't key cache-busting off a content hash the way a
// bundler output would. Bump CACHE_VERSION by hand whenever any precached
// file changes; the old cache is dropped on activate, and a stale-while-
// revalidate fetch handler means even a missed bump self-heals within one
// extra load instead of sticking forever.
//
// v4: craft-floor.css was linked from index.html but missing here, and
// craft-floor-v2.css (Impeccable polish pass) is new. Both are now
// precached so the full UI is available offline from the first load.
// v16: grouped settings, last-message previews, no tap boxes.
// v15: Pure theme pack (neutral white / true black) and grouped appearance settings.
// v26: media viewer physics (js/spring.js), shared-element open/close.
// v25: pop menus restyled to the original look (reference-ui.css, popmenu-skin.js).
// v27: Highlights (js/highlights.js, js/highlights-core.js, highlights.css).
// v28: call-denoiser.js precached (calls could lose noise removal offline); voice notes stay in their own chat.
// v29: chat photos/videos open in the fluid media viewer; calls list has no dividers.
// v31: fluid.css (sign-in shake and busy state), solid more-vert icon; gooey menu removed.
// (v30 briefly shipped js/goo.js)
// v32: live wallpapers (sunset-bird poster precached; video bypasses the worker).
// v33: chat list heading reads "STAY Chat".
// v35: tab data (js/tabdata.js) prefetched behind the splash; splash skipped on sign-in/up.
// v34: splash screen (assets/softronics.png) held until the chat list and wallpapers are ready.
// v36: sheets.css (iOS-style forward + call-details sheets; no dividers on People).
// v37: Calls filter highlight rebuilt (no stacked white shapes); forward sheet always has search.
// v38: STAY sheet design for forward + call details (monochrome, selected-chats tray, call back).
// v39: attach and chat menus restyled (new icons, glass card, pill Cancel).
// v40: pop menu entrance, press and dismiss motion.
// v41: pop menus can be pulled and spring back.
// v42: smoother message history scrolling.
// v43: new-chat and chat-row menus match the new menu design.
// v44: message menu matches the new menu design.
// v45: media screen Cancel matches the app.
// v46: new sign-in screen.
// v47: settings screen matches the reference.
// v48: settings icons traced from the reference.
// v49: sign-in backdrop is now the mountain photo (assets/auth-mountain.jpg).
// v50: mountain photo fills the whole screen (no side bars).
// v51: clean sign-in field focus; Spotify-style voice notes.
// v52: Back button / gesture steps out of chat, panels, menus and viewers (js/nav.js).
// v53/v54: rebrand Wisp -> STAY (new logo/icons). Old 'wisp-*' and 'zoviq-*' caches are dropped by activate.
// v55: new-chat sheet redesigned (sheets.css + js/chats.js newChatSheet).
// v79: suspended accounts get a clear sign-in message (js/auth.js). The staff console
// (admin.html, admin.css, js/admin.js) is deliberately not precached.
// v80: "Connect an AI agent" in the new-chat sheet (js/chats.js).
// v83: live voice calls with agents.
// v98: offline media (js/media-store.js, js/offline.js); avatars and sounds from Supabase public storage are cached at runtime.
// v99: keyboard gap fix, offline sync (js/sync.js); upload, contact-info, settings-skin were missing from the precache.
// v100: refine.css (UI refinement layer) and self-hosted IBM Plex Sans (assets/fonts).
// v101: refine.css adds Liquid Glass edges and concentric menu radii.
// v102: refine.css adds continuous (squircle) corners where supported.
// v103: refine.css menu layout (inset rows, icon column, separators, Cancel).
// v104: refine.css smooth gradient edges on menus and sheets; capsules stay round.
// v105: menu icons 22px on whole pixels (refine.css, js/util.js).
// v106: press-and-slide on the nav bar (js/nav-scrub.js, refine.css).
// v107: voice calls get a quick line to the desktop (js/agent-call.js).
const CACHE_VERSION = 'stay-shell-v107';
const PRECACHE = [
  '/', '/index.html', '/styles.css', '/call.css', '/theme-packs.css',
  '/craft-floor.css', '/craft-floor-v2.css', '/skin.css', '/reference-ui.css', '/ui-motion.css', '/media-gallery.css', '/highlights.css', '/auth.css', '/fluid.css', '/sheets.css', '/fluid-motion.css', '/refine.css', '/assets/fonts/ibm-plex-sans-latin-400-normal.woff2', '/assets/fonts/ibm-plex-sans-latin-500-normal.woff2', '/assets/fonts/ibm-plex-sans-latin-600-normal.woff2', '/js/fluid-motion.js', '/js/nav-scrub.js', '/manifest.webmanifest',
  '/js/app.js', '/js/nav.js', '/js/auth.js', '/js/cache.js', '/js/calls.js', '/js/agent-call.js', '/js/agent-screen.js', '/js/call-denoiser.js', '/js/chats.js', '/js/composer.js',
  '/js/crypto.js', '/js/gallery.js', '/js/spring.js', '/js/media-browser.js', '/js/db.js', '/js/env.js', '/js/media.js', '/js/motion.js', '/js/net.js', '/js/notify.js',
  '/js/outbox.js', '/js/phone.js', '/js/player.js', '/js/popmenu-skin.js', '/js/lock.js', '/js/panels.js', '/js/settings.js', '/js/state.js', '/js/theme.js',
  '/js/thread.js', '/js/tabdata.js', '/js/highlights.js', '/js/highlights-core.js', '/js/util.js', '/js/media-store.js', '/js/offline.js', '/js/new-chat.js', '/js/voice-dsp.js', '/js/voice-worklet.js', '/js/sync.js', '/js/upload.js', '/js/contact-info.js', '/js/settings-skin.js',
  '/assets/icon-192.png', '/assets/icon-512.png', '/assets/stay-mark.png', '/assets/favicon-32.png', '/assets/apple-touch-icon.png',
  '/assets/auth-mountain.jpg', '/assets/wallpapers/sunset-bird.jpg', '/assets/softronics.png',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // addAll() fails the whole install if any single file 404s — every path
    // above is relative to this file's own origin and known to exist, so a
    // failure here is loud on purpose (the install just doesn't take, old
    // worker keeps serving) rather than silently caching half a shell.
    await cache.addAll(PRECACHE);
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n !== CACHE_VERSION && n !== 'stay-vendor' && n !== 'stay-media' && n !== 'stay-public').map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

// Only same-origin GETs for the app shell go through the cache. Everything
// else — Supabase's REST/Realtime/Storage calls, /api/config, the esm.sh
// module CDN, any POST — is left completely alone (no respondWith at all),
// so this never risks serving stale data for a message, a signed media URL,
// or a websocket upgrade.
// Video is deliberately not shell: players ask for it in byte ranges (206),
// which Cache.put rejects and which a cached full 200 would break on Safari.
// The browser's own HTTP cache handles it correctly, so the worker stays out.
const isShellRequest = url => url.origin === self.location.origin &&
  !/\.(mp4|webm)$/.test(url.pathname) &&
  (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/js/') ||
   url.pathname.startsWith('/assets/') || /\.(css|webmanifest)$/.test(url.pathname));

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.headers.has('range')) return;
  const url = new URL(event.request.url);
  // Version-pinned library code; the app can't start offline without it.
  if (url.origin === 'https://esm.sh') {
    event.respondWith(caches.open('stay-vendor').then(async c => {
      const hit = await c.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok) c.put(event.request, res.clone());
      return res;
    }));
    return;
  }
  // Avatars, sounds and wallpapers in Supabase's public storage: cached as they
  // are seen (cache-first, refreshed in the background) so they show offline.
  // Opaque responses are kept too, since <img> loads them without CORS.
  if (url.pathname.includes('/storage/v1/object/public/')) {
    event.respondWith(caches.open('stay-public').then(async c => {
      const hit = await c.match(event.request);
      const net = fetch(event.request).then(res => {
        if (res && (res.ok || res.type === 'opaque')) {
          c.put(event.request, res.clone()).then(() => c.keys()).then(keys => {
            if (keys.length > 300) c.delete(keys[0]);
          }).catch(() => {});
        }
        return res;
      }).catch(() => null);
      return hit || (await net) || new Response('', { status: 504 });
    }));
    return;
  }
  if (!isShellRequest(url)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(event.request);
    // Stale-while-revalidate: an instant answer from cache when there is
    // one (this is what makes a 2G open feel instant, or work at all while
    // the radio is mid-handoff), plus a background refetch that quietly
    // updates the cache for next time so a real deploy still reaches people
    // within one extra load, without ever blocking this one on the network.
    const revalidate = fetch(event.request).then(res => {
      if (res && res.ok) cache.put(event.request, res.clone());
      return res;
    }).catch(() => null);
    // Newest code first so a deploy shows on the next open; the cache covers
    // offline and very slow connections.
    const slow = new Promise(r => setTimeout(r, 3000, null));
    const fresh = await Promise.race([revalidate, cached ? slow : revalidate]);
    return (fresh?.ok && fresh) || cached || new Response('Offline and not yet cached.', { status: 503 });
  })());
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data.json(); } catch { payload = { title: 'STAY', body: event.data?.text() || '' }; }
  const data = payload.data || payload;
  event.waitUntil(self.registration.showNotification(data.title || 'STAY', {
    body: data.body || 'New message',
    tag: data.chat_id || 'stay',
    data,
    renotify: true,
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = '/#chat/' + (event.notification.data?.chat_id || '');
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
