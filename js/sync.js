// Saves recent messages of every chat on this device, so chats that were never
// opened here can still be read offline.
import { sb } from './db.js';
import { S } from './state.js';
import { getCachedThread, setCachedThread } from './cache.js';
import { loadPeople } from './chats.js';
import { MSG_COLS } from './thread.js';
import { isOnline, isSlowNetwork } from './net.js';

let running = false;

async function rows(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function syncOne(c) {
  const saved = await getCachedThread(c.chat_id);
  const newest = saved?.msgs?.at(-1)?.created_at;
  if (newest && new Date(newest) >= new Date(c.last_at || 0)) return;

  const msgs = (await rows(sb.from('messages').select(MSG_COLS).eq('chat_id', c.chat_id)
    .order('created_at', { ascending: false }).limit(isSlowNetwork() ? 30 : 60))).reverse();
  const ids = msgs.map(m => m.id);
  const members = await rows(sb.from('chat_members').select('*').eq('chat_id', c.chat_id));
  const [status, reacts] = ids.length ? await Promise.all([
    rows(sb.from('message_status').select('*').in('message_id', ids)),
    rows(sb.from('reactions').select('*').in('message_id', ids)),
  ]) : [[], []];
  await loadPeople(members.map(m => m.user_id));
  if (S.chat?.chat_id === c.chat_id) return; // the open chat saves itself

  await setCachedThread(c.chat_id, {
    msgs, status, reacts, members,
    people: members.map(m => S.people.get(m.user_id)).filter(Boolean),
    starred: saved?.starred || [], bookmarked: saved?.bookmarked || [], at: Date.now(),
  });
}

export async function syncChats() {
  if (running) return;
  running = true;
  try {
    for (const c of [...S.chats]) {
      if (!isOnline()) break;
      // Locked chats stay behind their PIN; encrypted ones are saved when opened.
      if (c.locked || c.e2ee) continue;
      try { await syncOne(c); } catch { /* weak link: try again next time */ }
    }
  } finally { running = false; }
}
