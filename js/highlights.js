/* Wisp Highlights: what in this chat is actually about you.

   Two surfaces share this file:
   - the sheet (openHighlights): every flagged message, grouped, with the reason
     and the exact priority beside each one, plus a count of what can wait;
   - the banner (refreshHighlightsBanner): one line above the thread when you open
     a chat that has things waiting ("3 need you · 2 due").

   The ranking itself lives in highlights-core.js (pure, unit-tested). This file
   only fetches, decrypts, draws, and wires the actions. */

import { sb, ins, del } from './db.js';
import { S, nameOf } from './state.js';
import { h, clear, $, oops, toast, modal, closeModal, iconEl, dayLabel, clock } from './util.js';
import { openBody } from './crypto.js';
import { analyze, headline } from './highlights-core.js';
import { loadOlder, jumpTo, setReply } from './thread.js';

const COLS = 'id, chat_id, sender_id, kind, body, cipher, iv, attachment, meta, reply_to, pinned_at, deleted_all, expires_at, created_at';
const CAP = 600;                       // newest messages read per window
const MAX_BACK_MS = 30 * 864e5;        // never read further back than 30 days
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/* ── "since you left" ─────────────────────────────────────────────────── */
// openChat() marks the chat read a moment after it opens, so the moment you last
// read it has to be remembered here, before that happens.
export function rememberUnread(chatId, lastReadAt, unread) {
  S.unreadSince = unread > 0 && lastReadAt && !String(lastReadAt).startsWith('1970')
    ? { chatId, at: lastReadAt, unread } : null;
}
const sinceFor = chatId => (S.unreadSince?.chatId === chatId ? S.unreadSince : null);

/* ── what you have already ticked off (this device only) ──────────────── */
const doneKey = id => `wisp:hl:done:${id}`;
const loadDone = id => { try { return new Set(JSON.parse(localStorage.getItem(doneKey(id)) || '[]')); } catch { return new Set(); } };
const saveDone = (id, set) => { try { localStorage.setItem(doneKey(id), JSON.stringify([...set].slice(-300))); } catch { /* private mode: it just won't persist */ } };

/* ── data ─────────────────────────────────────────────────────────────── */
async function compute(chat, sinceISO) {
  const since = new Date(Math.max(new Date(sinceISO).getTime(), Date.now() - MAX_BACK_MS)).toISOString();

  const { data, error } = await sb.from('messages').select(COLS).eq('chat_id', chat.chat_id)
    .gt('created_at', since).order('created_at', { ascending: false }).limit(CAP);
  if (error) throw error;
  const rows = data.slice().reverse();
  if (chat.e2ee) for (const m of rows) if (m.cipher) m.body = await openBody(m.chat_id, m.cipher, m.iv) ?? null;
  const live = rows.filter(m => !m.expires_at || new Date(m.expires_at) > new Date());

  // Extras are best-effort: if one fails the ranking still works from the text alone.
  const mentioned = new Set(), authors = new Map(), openPolls = new Set();
  await Promise.all([
    (async () => {
      const { data: mm } = await sb.from('mentions').select('message_id, messages!inner(chat_id, created_at)')
        .eq('user_id', S.me.id).eq('messages.chat_id', chat.chat_id).gt('messages.created_at', since);
      (mm || []).forEach(r => mentioned.add(r.message_id));
    })().catch(() => {}),
    (async () => {
      const have = new Set(live.map(m => m.id));
      const missing = [...new Set(live.map(m => m.reply_to).filter(id => id && !have.has(id)))];
      for (const part of chunk(missing, 40)) {
        const { data: pp } = await sb.from('messages').select('id, sender_id').in('id', part);
        (pp || []).forEach(r => authors.set(r.id, r.sender_id));
      }
    })().catch(() => {}),
    (async () => {
      const ids = live.filter(m => m.kind === 'poll').map(m => m.id);
      if (!ids.length) return;
      const { data: polls } = await sb.from('polls').select('id, message_id, closed').in('message_id', ids.slice(0, 40));
      const open = (polls || []).filter(p => !p.closed);
      if (!open.length) return;
      const { data: votes } = await sb.from('poll_votes').select('poll_id').eq('user_id', S.me.id).in('poll_id', open.map(p => p.id));
      const voted = new Set((votes || []).map(v => v.poll_id));
      open.filter(p => !voted.has(p.id)).forEach(p => openPolls.add(p.message_id));
    })().catch(() => {}),
  ]);

  const result = analyze({
    msgs: live, me: { id: S.me.id, name: S.me.display_name }, chatType: chat.type,
    now: new Date(), mentioned, authors, openPolls, done: loadDone(chat.chat_id),
  });
  return { ...result, rows: live, capped: data.length >= CAP, since };
}

/* ── getting to a message that may not be loaded yet ──────────────────── */
export async function jumpToMessage(id) {
  const q = () => document.querySelector(`[data-mid="${id}"]`);
  for (let i = 0; i < 14 && !q(); i++) {
    const before = S.msgs.length;
    await loadOlder();
    if (S.msgs.length === before) break;           // nothing older left
    await new Promise(r => requestAnimationFrame(r));
  }
  if (q()) jumpTo(id); else toast('That message is too far back to load.');
}

/* ── the sheet ────────────────────────────────────────────────────────── */
const LEVEL_WORD = { high: 'High', med: 'Medium', low: 'Low' };
const WINDOWS = [
  { k: '24', label: '24h', hours: 24 },
  { k: '72', label: '3 days', hours: 72 },
  { k: '168', label: '7 days', hours: 168 },
];

export async function openHighlights(windowKey) {
  const chat = S.chat;
  if (!chat) return;
  if (chat.locked && !S.unlocked.has(chat.chat_id)) return;
  const remembered = sinceFor(chat.chat_id);
  const key = windowKey || (remembered ? 'since' : '24');
  const wins = [...(remembered ? [{ k: 'since', label: 'Since you left' }] : []), ...WINDOWS];
  const win = wins.find(w => w.k === key) || wins[0];
  const sinceISO = win.k === 'since' ? remembered.at : new Date(Date.now() - win.hours * 3600e3).toISOString();

  const body = h('div', { class: 'hl-body' }, h('p', { class: 'hl-loading' }, 'Reading the chat…'));
  const tabs = h('div', { class: 'seg hl-tabs', role: 'tablist' }, wins.map(w => h('button', {
    class: w.k === win.k ? 'is-on' : '', role: 'tab', 'aria-selected': String(w.k === win.k),
    onclick: () => { closeModal(); openHighlights(w.k); },
  }, w.label)));
  modal(
    h('h3', { class: 'display' }, 'Highlights'),
    h('p', { class: 'hl-sub' }, chat.name || 'Chat'),
    tabs, body,
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));

  let res;
  try { res = await compute(chat, sinceISO); }
  catch (e) { closeModal(); return oops(e); }
  if (S.chat?.chat_id !== chat.chat_id) return;
  draw(body, chat, res, win, sinceISO);
}

function draw(body, chat, res, win, sinceISO) {
  const { items, counts } = res;
  const rerender = async () => {
    const fresh = await compute(chat, sinceISO).catch(() => null);
    if (fresh && S.chat?.chat_id === chat.chat_id && body.isConnected) draw(body, chat, fresh, win, sinceISO);
  };
  clear(body);

  if (!counts.fromOthers) {
    body.append(h('div', { class: 'hl-empty' }, h('b', {}, 'Nothing from others'), h('span', {}, 'No one else has written in this window.')));
    return;
  }

  // 1. the exact numbers
  const nHigh = counts.high, nMed = counts.med, nLow = counts.low;
  const total = counts.fromOthers;
  const seg = (cls, n) => n ? h('i', { class: cls, style: { flex: String(n) } }) : null;
  const sinceText = win.k === 'since'
    ? `since you last read it, ${dayLabel(sinceISO).toLowerCase()} ${clock(sinceISO)}`
    : `in the last ${win.label}`;
  const next = res.upcoming[0];
  body.append(h('section', { class: 'hl-sum' },
    h('p', { class: 'hl-lead' }, h('b', {}, String(total)), ` message${total === 1 ? '' : 's'} from others ${sinceText}`),
    h('div', { class: 'hl-bar', role: 'img', 'aria-label': `${nHigh} high, ${nMed} medium, ${nLow} low priority, ${counts.canWait} can wait` },
      seg('high', nHigh), seg('med', nMed), seg('low', nLow), seg('wait', counts.canWait)),
    h('ul', { class: 'hl-legend' },
      legend('high', nHigh, 'high'), legend('med', nMed, 'medium'), legend('low', nLow, 'low'), legend('wait', counts.canWait, 'can wait')),
    next && h('button', { class: 'hl-next', type: 'button', onclick: () => { closeModal(); jumpToMessage(next.m.id); } },
      iconEl('clock', 15),
      h('span', {}, h('b', {}, 'Next due: '), `${next.due.label} · ${next.due.rel}`,
        h('small', {}, next.body.slice(0, 70) + (next.body.length > 70 ? '…' : ''))))));

  // 2. one section per priority level: the same split as the bar, so every number agrees
  const list = h('div', { class: 'hl-scroll' });
  const section = (title, hint, arr) => arr.length && list.append(h('section', { class: 'hl-sec' },
    h('h4', {}, title, h('span', { class: 'hl-n' }, String(arr.length))),
    hint && h('p', { class: 'hl-hint' }, hint),
    arr.map(it => card(it, chat, rerender))));
  section('High priority', 'Aimed at you, urgent, or due within 48 hours.', items.filter(i => i.level === 'high'));
  section('Medium', 'Later deadlines, pins, and messages to everyone.', items.filter(i => i.level === 'med'));
  section('Low', 'Files, photos, links, and deadlines already past.', items.filter(i => i.level === 'low'));

  if (!items.length) list.append(h('div', { class: 'hl-empty' },
    h('b', {}, 'Nothing needs you'),
    h('span', {}, `${counts.canWait} message${counts.canWait === 1 ? '' : 's'} can wait.`)));

  // 3. the footnotes that make the numbers trustworthy
  const notes = [];
  if (counts.handled) notes.push(`${counts.handled} already answered by you`);
  if (counts.ticked) notes.push(h('button', {
    class: 'hl-link', onclick: () => { localStorage.removeItem(doneKey(chat.chat_id)); rerender(); },
  }, `${counts.ticked} marked done · show again`));
  if (res.capped) notes.push(`Read the latest ${CAP} messages only`);
  list.append(h('footer', { class: 'hl-foot' },
    counts.canWait ? h('p', {}, h('b', {}, String(counts.canWait)), ` other message${counts.canWait === 1 ? '' : 's'} can wait: no mention, question, deadline or file.`) : null,
    notes.length ? h('p', { class: 'hl-notes' }, notes.flatMap((n, i) => i ? [' · ', n] : [n])) : null,
    h('button', {
      class: 'btn small ghost',
      onclick: () => { const first = res.rows.find(m => m.sender_id !== S.me.id); closeModal(); if (first) jumpToMessage(first.id); },
    }, 'Jump to the first message')));
  body.append(list);
}

const legend = (cls, n, word) => h('li', {}, h('i', { class: cls }), h('b', {}, String(n)), ' ' + word);

function card(it, chat, rerender) {
  const { m, level, reasons, due } = it;
  const chips = reasons.filter(r => r.key !== 'due' || !due).map(r => h('span', { class: 'hl-chip' }, r.label));
  if (due) chips.push(h('span', { class: 'hl-chip due ' + due.state },
    iconEl('clock', 12), due.state === 'passed' ? `Was ${due.label}` : `Due ${due.label} · ${due.rel}`));
  const text = it.body || (m.kind === 'document' && m.attachment?.name) || ({ image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', poll: 'Poll' }[m.kind]) || 'Message';

  const act = (icon, label, fn, on) => h('button', {
    class: 'hl-act' + (on ? ' on' : ''), type: 'button', onclick: e => { e.stopPropagation(); fn(e); },
  }, iconEl(icon, 15), label);

  const saved = S.bookmarked.has(m.id);
  return h('article', { class: 'hl-card ' + level, tabindex: '0', role: 'button',
    'aria-label': `${LEVEL_WORD[level]} priority from ${nameOf(m.sender_id)}: ${text.slice(0, 80)}`,
    onclick: () => { closeModal(); jumpToMessage(m.id); },
    onkeydown: e => { if (e.key === 'Enter') { closeModal(); jumpToMessage(m.id); } } },
  h('div', { class: 'hl-top' },
    h('span', { class: 'hl-who' }, nameOf(m.sender_id)),
    h('span', { class: 'hl-when' }, `${dayLabel(m.created_at)}, ${clock(m.created_at)}`),
    h('span', { class: 'hl-level ' + level }, h('i'), LEVEL_WORD[level])),
  h('p', { class: 'hl-text' }, text),
  h('div', { class: 'hl-chips' }, chips),
  h('div', { class: 'hl-acts' },
    it.waiting && act('reply', 'Reply', () => { closeModal(); setReply(m); }),
    act('bookmark', saved ? 'Saved' : 'Later', async e => {
      const btn = e.currentTarget;
      try {
        if (S.bookmarked.has(m.id)) { await del('bookmarks', { message_id: m.id, user_id: S.me.id }); S.bookmarked.delete(m.id); }
        else { await ins('bookmarks', { message_id: m.id, user_id: S.me.id, note: 'From Highlights' }); S.bookmarked.add(m.id); }
        const on = S.bookmarked.has(m.id);
        btn.classList.toggle('on', on); btn.lastChild.textContent = on ? 'Saved' : 'Later';
      } catch (err) { oops(err); }
    }, saved),
    act('check', 'Done', () => {
      const done = loadDone(chat.chat_id); done.add(m.id); saveDone(chat.chat_id, done);
      rerender();
    })));
}

/* ── the banner above the thread ──────────────────────────────────────── */
export function hideHighlightsBanner() {
  const pill = $('#hl-pill');
  if (pill) pill.hidden = true;
}

export async function refreshHighlightsBanner(chatId) {
  hideHighlightsBanner();
  const pill = $('#hl-pill');
  const chat = S.chat;
  const remembered = sinceFor(chatId);
  if (!pill || !chat || chat.chat_id !== chatId || !remembered) return;
  if (chat.locked && !S.unlocked.has(chatId)) return;
  let res;
  try { res = await compute(chat, remembered.at); } catch { return; }       // a banner is never worth an error toast
  if (S.chat?.chat_id !== chatId) return;
  const { counts } = res;
  // A short DM is just a conversation. The banner earns its place in groups, and in
  // DMs only once there is a real pile to look through.
  if (!(counts.high || counts.deadlines)) return;
  if (chat.type === 'dm' && counts.fromOthers < 8) return;
  const text = headline(counts);
  clear($('#hl-pill-text')).append(h('b', {}, text), h('span', {}, ` of ${counts.fromOthers} new`));
  pill.dataset.level = counts.high ? 'high' : 'med';
  pill.setAttribute('aria-label', `Open Highlights: ${text}`);
  pill.hidden = false;
}

export function mountHighlights() {
  const pill = $('#hl-pill');
  if (!pill) return;
  $('#hl-pill-open').onclick = () => openHighlights(sinceFor(S.chat?.chat_id) ? 'since' : undefined);
  $('#hl-pill-x').onclick = () => { pill.hidden = true; };
}
