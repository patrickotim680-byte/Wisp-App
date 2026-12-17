/* The data behind People, Calls and Saved.

   Those tabs used to clear the list and then ask the server, so every tap was a
   blank pane until the answer came back. Now each one is fetched once while the
   splash is up (prefetchTabs), kept here, and drawn straight from memory when
   the tab is opened; a quiet refetch then redraws only if something changed.
   This is a cache for display, never a source of truth: it lives in memory for
   the session and is thrown away on reload and on sign-out. */
import { sb, rpc, sel } from './db.js';
import { S } from './state.js';

const MESSAGE = 'message_id, messages(*, chats(name, type))';
const loaders = {
  people: async () => {
    const contacts = await sel('contacts', { eq: { user_id: S.me.id } });
    const ids = contacts.map(c => c.contact_id);
    return ids.length ? await rpc('people_info', { p_ids: ids }) : [];
  },
  calls: async () => (await import('./calls.js')).callHistory(),
  starred: async () => {
    const { data, error } = await sb.from('stars').select(MESSAGE).eq('user_id', S.me.id);
    if (error) throw error;
    return data || [];
  },
  later: async () => {
    const { data, error } = await sb.from('bookmarks').select('message_id, note, created_at, messages(*, chats(name, type))').eq('user_id', S.me.id);
    if (error) throw error;
    return data || [];
  },
  scheduled: async () => {
    const { data, error } = await sb.from('scheduled_messages').select('*, chats(name)').eq('sender_id', S.me.id).order('send_at');
    if (error) throw error;
    return data || [];
  },
};

const cache = new Map();      // key -> { data, json }
const inflight = new Map();   // key -> Promise, so a tap during a prefetch joins it

/* What is already known, or undefined if nothing has landed yet. */
const saved = k => `stay.tab.${S.me?.id}.${k}`;
export const peek = key => {
  const hit = cache.get(key);
  if (hit) return hit.data;
  // Last copy kept on this device, so People, Calls and Saved still open offline.
  try {
    const raw = S.me && localStorage.getItem(saved(key));
    if (raw) { const data = JSON.parse(raw); cache.set(key, { data, json: raw }); return data; }
  } catch { /* unreadable copy: behave as if there were none */ }
  return undefined;
};

/* Forget one entry: for the moment an edit makes the stored copy wrong, so the
   next open waits for the truth instead of flashing the old rows first. */
export const drop = key => { cache.delete(key); try { localStorage.removeItem(saved(key)); } catch { /* ignore */ } };

/* Always asks the server. Resolves { data, changed }: changed is false when the
   answer is identical to what was already cached, so callers can skip a redraw. */
export function load(key) {
  if (inflight.has(key)) return inflight.get(key);
  const before = cache.get(key)?.json;
  const p = loaders[key]().then(data => {
    const json = JSON.stringify(data);
    cache.set(key, { data, json });
    try { localStorage.setItem(saved(key), json); } catch { /* storage full: memory copy still works */ }
    return { data, changed: json !== before };
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/* Everything the three tabs need, in parallel. Never rejects: a tab whose
   prefetch failed simply loads when it is opened, as it always did. */
export function prefetchTabs() {
  return Promise.allSettled(Object.keys(loaders).map(load));
}
