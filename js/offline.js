// Small offline helpers shared by boot code.
import { clearMediaCache } from './media-store.js';

/* The Supabase client (and everything it imports) comes from esm.sh. The
   service worker caches those files as they are fetched, but the very first
   page load happens before the worker controls the page, so none of them were
   caught. Re-requesting what this page already loaded fills the cache, and
   from then on the app opens with no network at all. */
export function warmVendorCache() {
  if (!('caches' in self) || navigator.onLine === false) return;
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(u => u.startsWith('https://esm.sh/'));
  if (!urls.length) return;
  caches.open('stay-vendor').then(async c => {
    for (const u of urls) { try { if (!await c.match(u)) await c.add(u); } catch { /* try next time */ } }
  }).catch(() => {});
}

/* Sign-out: drop the on-device copies of this account's media and tab lists. */
export function clearOfflineData() {
  clearMediaCache();
  try {
    Object.keys(localStorage).filter(k => k.startsWith('stay.tab.')).forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
