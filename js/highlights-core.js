/* Wisp Highlights: the priority engine.

   Takes the messages you missed in a chat and works out, per message, *why* it
   matters to you and how much. No model, no network: plain rules, so the answer
   is the same every time and every flag can be explained in one short phrase.

   Pure functions only (no DOM, no database), so tests/ui/highlights.test.mjs can
   run it under Node.

   Priority levels
     high  needs you: mentioned, replied to, asked directly, poll to vote on,
           marked urgent, or a deadline within 48 hours
     med   worth acting on: a later deadline, addressed to everyone, pinned
     low   good to know: files, photos, links, deadlines that already passed

   Anything that matches nothing is "can wait" and is only counted, never listed. */

export const LEVELS = ['high', 'med', 'low'];

const SOON_MS = 48 * 3600e3;

/* ── pattern tables ────────────────────────────────────────────────────── */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MON_RE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAYS = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6,
};
const FULL_DAY_RE = /\b(?:(next|this|on|by|before|until|till)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/;
// "sat", "wed", "mon" are also ordinary words, so the short forms only count
// right after a word that makes it a day ("on sat", "by fri", "next mon").
const SHORT_DAY_RE = /\b(next|this|on|by|before|until|till)\s+(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/;
const DATE_DM_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON_RE})\\b`);
const DATE_MD_RE = new RegExp(`\\b(${MON_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`);
const T12_RE = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/;
const T24_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
const EVENT_RE = /\b(deadline|due|submit|submission|submitting|hand ?in|exam|exams|test|quiz|assignment|assessment|presentation|meeting|meet|class|lecture|practical|lab|rehearsal|practice|training|service|interview|appointment|event|party|dinner|lunch|match|game|trip|flight|reminder|don'?t forget|remember|latest|register|registration|closes|closing|starts|starting|begins|venue|tonight)\b/;
const URGENT_RE = /\b(asap|urgent|urgently|emergency|immediately|right now)\b/;
const QUESTION_RE = /\?|^\s*(can|could|will|would|do|does|did|are|is|am|have|has|should|shall|when|where|what|who|why|how|which)\b/i;
const REQUEST_RE = /\b(please|pls|plz|kindly|can you|could you|will you|would you|send me|bring|remind me|call me|text me|let me know|confirm|tell me|i need you|need you to)\b/i;
const EVERYONE_RE = /(^|\s)@(all|everyone|channel|here)\b/i;
const EVERYONE_WORD_RE = /\b(everyone|everybody|all of you|guys)\b/i;
const URL_RE = /https?:\/\/\S+/i;

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/* ── when is this about? ───────────────────────────────────────────────── */

/** Pulls a date and/or time out of a message and resolves it against the moment
 *  the message was *sent* ("tomorrow" means tomorrow relative to then).
 *  Returns null unless the message really reads like something with a time on it. */
export function extractWhen(text, sentAt) {
  const t = String(text || '').toLowerCase();
  if (!t) return null;
  const base = new Date(sentAt);
  const b0 = startOfDay(base);

  // time of day
  let hh = null, mm = 0;
  const m12 = t.match(T12_RE), m24 = t.match(T24_RE);
  if (m12) { hh = Number(m12[1]) % 12 + (m12[3] === 'pm' ? 12 : 0); mm = Number(m12[2] || 0); }
  else if (m24) { hh = Number(m24[1]); mm = Number(m24[2]); }
  else if (/\bnoon\b/.test(t)) hh = 12;
  else if (/\bmidnight\b/.test(t)) { hh = 23; mm = 59; }
  const hasTime = hh !== null;

  // which day
  let day = null, dayWord = null;
  const wd = t.match(FULL_DAY_RE) || t.match(SHORT_DAY_RE);
  let md;
  if (/\bday after tomorrow\b/.test(t)) { day = addDays(b0, 2); dayWord = 'day after tomorrow'; }
  else if (/\b(tomorrow|tmrw|tmr|tomorow)\b/.test(t)) { day = addDays(b0, 1); dayWord = 'tomorrow'; }
  else if (/\b(today|tonight|this (?:morning|afternoon|evening))\b/.test(t)) { day = b0; dayWord = 'today'; }
  else if ((md = t.match(DATE_DM_RE))) day = dateFrom(Number(md[1]), md[2], b0);
  else if ((md = t.match(DATE_MD_RE))) day = dateFrom(Number(md[2]), md[1], b0);
  else if (wd) {
    const prefix = wd.length === 3 ? wd[1] : null;
    const target = WEEKDAYS[wd.length === 3 ? wd[2] : wd[1]];
    let ahead = (target - b0.getDay() + 7) % 7;
    if (ahead === 0) {
      // same weekday as the message: today if the time is still ahead, else next week
      const later = hasTime && (hh * 60 + mm) > (base.getHours() * 60 + base.getMinutes());
      if (prefix === 'next' || !later) ahead = 7;
    }
    day = addDays(b0, ahead);
  }
  if (!day && !hasTime) return null;
  // A bare "today" or "friday" in chit-chat is not a plan. Wanting a date alone to
  // count, the message also has to talk about something that happens.
  if (!hasTime && !EVENT_RE.test(t)) return null;

  let due;
  if (day) {
    due = new Date(day);
    if (hasTime) due.setHours(hh, mm, 0, 0);
    else if (/\btonight\b/.test(t)) due.setHours(20, 0, 0, 0);
    else due.setHours(23, 59, 0, 0);
  } else {
    // a time with no day: the next time that clock reading comes round after it was sent
    due = new Date(b0); due.setHours(hh, mm, 0, 0);
    if (due <= base) due = addDays(due, 1), due.setHours(hh, mm, 0, 0);
  }
  return { due, hasTime: hasTime || /\btonight\b/.test(t), dayWord };
}

function dateFrom(dayNum, monthText, b0) {
  const mon = MONTHS[monthText.slice(0, 3)];
  if (mon === undefined || dayNum < 1 || dayNum > 31) return null;
  let d = new Date(b0.getFullYear(), mon, dayNum);
  if (d.getMonth() !== mon) return null;             // 31 feb and friends
  if (d < addDays(b0, -1)) d = new Date(b0.getFullYear() + 1, mon, dayNum);
  return d;
}

const pad = n => String(n).padStart(2, '0');
function clockText(d, locale) {
  try { return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }); }
  catch { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
}
function dateText(d, now, locale) {
  const diff = Math.round((startOfDay(d) - startOfDay(now)) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  try { return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }); }
  catch { return d.toDateString(); }
}
/** "in 25 min", "in 3 h", "in 2 days", "passed" */
export function relText(due, now) {
  const ms = due - now;
  if (ms <= 0) return 'passed';
  const min = Math.round(ms / 60e3);
  if (min < 60) return `in ${Math.max(1, min)} min`;
  const hrs = Math.round(ms / 3600e3);
  if (hrs < 24) return `in ${hrs} h`;
  const days = Math.round(ms / 864e5);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}
export function describeDue(w, now, locale) {
  const state = w.due <= now ? 'passed' : (w.due - now <= SOON_MS ? 'soon' : 'later');
  const label = dateText(w.due, now, locale) + (w.hasTime ? ', ' + clockText(w.due, locale) : '');
  return { date: w.due, label, rel: relText(w.due, now), state, hasTime: w.hasTime };
}

/* ── the engine ────────────────────────────────────────────────────────── */

const FILE_KINDS = { document: 'File', image: 'Photo', video: 'Video', audio: 'Audio' };
const NEEDS_REPLY = new Set(['mention', 'reply', 'named', 'question', 'request']);

/** Does `text` address this person by name? Plain first names are matched
 *  case-sensitively and only when the message also asks or requests something or
 *  opens with the name, so "Grace" the person is caught and "grace of God" is not. */
export function namesYou(text, name, { askingSomething = false } = {}) {
  const full = String(name || '').trim();
  if (!full) return { at: false, plain: false };
  const first = full.split(/\s+/)[0];
  const forms = [...new Set([full, first].filter(x => x.length >= 3))].map(escRe);
  if (!forms.length) return { at: false, plain: false };
  const alt = forms.join('|');
  const at = new RegExp(`(^|[^\\w])@(?:${alt})\\b`, 'i').test(text);
  const cap = new RegExp(`(^|[^\\w])(?:${alt})\\b`).test(text);
  const opens = new RegExp(`(^|[\\s])(?:${alt})\\s*[,:!]`).test(text);
  return { at, plain: cap && (askingSomething || opens) };
}

/**
 * @param {object} p
 * @param {Array}  p.msgs        messages in the window, oldest first, bodies already decrypted
 * @param {object} p.me          { id, name }
 * @param {string} p.chatType    'dm' | 'group' | 'broadcast'
 * @param {Date}   p.now
 * @param {Set}    [p.mentioned] ids of messages that @mention me (the mentions table)
 * @param {Map}    [p.authors]   message id -> sender id, for reply targets outside the window
 * @param {Set}    [p.openPolls] ids of poll messages I have not voted on yet
 * @param {Set}    [p.done]      ids I already ticked off
 * @param {string} [p.locale]
 */
export function analyze({ msgs, me, chatType = 'group', now = new Date(), mentioned = new Set(), authors = new Map(), openPolls = new Set(), done = new Set(), locale }) {
  const isDm = chatType === 'dm';
  const byId = new Map(msgs.map(m => [m.id, m]));
  const mine = msgs.filter(m => m.sender_id === me.id);
  const myLastAt = mine.length ? new Date(mine[mine.length - 1].created_at).getTime() : 0;
  const repliedTo = new Set(mine.map(m => m.reply_to).filter(Boolean));

  const items = [];
  let others = 0, handled = 0, ticked = 0;

  for (const m of msgs) {
    if (m.sender_id === me.id || m.kind === 'system' || m.kind === 'call' || m.deleted_all || m.hiddenLocal) continue;
    others++;
    const body = String(m.body || '').replace(/\s+/g, ' ').trim();
    const reasons = [];
    const add = (key, label, score) => reasons.push({ key, label, score });

    const asks = QUESTION_RE.test(body);
    const wants = REQUEST_RE.test(body);

    // — aimed at you —
    const nm = namesYou(body, me.name, { askingSomething: asks || wants });
    const isMention = mentioned.has(m.id) || nm.at;
    if (isMention) add('mention', 'Mentioned you', 100);
    const parent = m.reply_to ? (byId.get(m.reply_to)?.sender_id ?? authors.get(m.reply_to)) : null;
    if (parent && parent === me.id) add('reply', 'Replied to you', 95);
    if (!isDm && !isMention && nm.plain) add('named', 'Used your name', (asks || wants) ? 90 : 75);
    if (isDm && asks && body) add('question', 'Asked you a question', 70);
    if (isDm && wants && !asks) add('request', 'Asked you for something', 60);
    if (!isDm && (EVERYONE_RE.test(body) || (EVERYONE_WORD_RE.test(body) && (asks || wants)))) add('everyone', 'Addressed to everyone', 50);

    // — time —
    let due = null;
    const w = extractWhen(body, m.created_at);
    if (w) {
      due = describeDue(w, now, locale);
      add('due', due.state === 'passed' ? 'Time-sensitive (passed)' : 'Time-sensitive', due.state === 'soon' ? 80 : due.state === 'later' ? 55 : 20);
    }
    if (URGENT_RE.test(body.toLowerCase())) add('urgent', 'Marked urgent', 80);

    // — things to act on —
    if (m.kind === 'poll' && openPolls.has(m.id)) add('poll', 'Poll needs your vote', 85);
    if (m.pinned_at) add('pinned', 'Pinned', 45);

    // — things to look at —
    if (FILE_KINDS[m.kind] && m.attachment) add('file', FILE_KINDS[m.kind], m.kind === 'document' ? 35 : 20);
    if (URL_RE.test(body)) add('link', 'Link', 30);

    if (!reasons.length) continue;

    // already dealt with? You replied to it directly, or (in a DM) you spoke after it.
    const answered = repliedTo.has(m.id) || (isDm && myLastAt > new Date(m.created_at).getTime());
    // An answered *question* takes its time reference with it ("coming tonight?" / "yes").
    // An announcement with a deadline stays: replying "ok" doesn't make the date go away.
    const live = answered
      ? reasons.filter(r => !NEEDS_REPLY.has(r.key) && r.key !== 'urgent' && !(asks && r.key === 'due'))
      : reasons;
    if (!live.length) { handled++; continue; }
    if (done.has(m.id)) { ticked++; continue; }

    live.sort((a, b) => b.score - a.score);
    const score = Math.min(100, live[0].score + Math.min(3, live.length - 1) * 3);
    const level = score >= 70 ? 'high' : score >= 45 ? 'med' : 'low';
    // "waiting on you": a reply-worthy message nobody has answered
    const waiting = live.some(r => NEEDS_REPLY.has(r.key));
    items.push({ m, body, level, score, reasons: live, due, waiting });
  }

  // Most important first; among equals the newest. Deadlines order by when they fall due.
  items.sort((a, b) => b.score - a.score || new Date(b.m.created_at) - new Date(a.m.created_at));

  const high = items.filter(i => i.level === 'high');
  const upcoming = items.filter(i => i.due && i.due.state !== 'passed')
    .sort((a, b) => a.due.date - b.due.date);
  const counts = {
    total: msgs.length,
    fromOthers: others,
    high: high.length,
    med: items.filter(i => i.level === 'med').length,
    low: items.filter(i => i.level === 'low').length,
    deadlines: upcoming.length,
    files: items.filter(i => i.reasons.some(r => r.key === 'file')).length,
    links: items.filter(i => i.reasons.some(r => r.key === 'link')).length,
    pinned: items.filter(i => i.reasons.some(r => r.key === 'pinned')).length,
    flagged: items.length,
    handled, ticked,
    canWait: Math.max(0, others - items.length - handled - ticked),
  };
  return { items, upcoming, counts };
}

/** One line for the banner above the thread: "3 high priority · 2 due". Uses the same
 *  counts as the sheet's sections, so the two can never disagree. */
export function headline(counts) {
  const parts = [];
  if (counts.high) parts.push(`${counts.high} high priority`);
  if (counts.deadlines) parts.push(`${counts.deadlines} due`);
  if (!parts.length && counts.files) parts.push(`${counts.files} file${counts.files === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
