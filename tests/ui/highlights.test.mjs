// Highlights priority engine (js/highlights-core.js). Pure functions, runs under Node.
import assert from 'node:assert/strict';
import { analyze, extractWhen, namesYou, headline } from '../../js/highlights-core.js';

const ME = { id: 'me', name: 'Grace Okafor' };
// Wed 16 Dec 2026, 10:00 local
const NOW = new Date(2026, 11, 16, 10, 0, 0);
let n = 0;
const msg = (from, body, extra = {}) => ({
  id: 'm' + (++n), sender_id: from, kind: 'text', body,
  created_at: new Date(NOW.getTime() - (100 - n) * 60e3).toISOString(), ...extra,
});
const run = (msgs, o = {}) => analyze({ msgs, me: ME, chatType: 'group', now: NOW, ...o });
const keys = i => i.reasons.map(r => r.key);

// ── time extraction ──
{
  const sent = new Date(2026, 11, 16, 9, 0);                   // Wed 9:00
  let w = extractWhen('Meeting tomorrow at 5pm', sent);
  assert.equal(w.due.getTime(), new Date(2026, 11, 17, 17, 0).getTime());
  w = extractWhen('exam on friday', sent);
  assert.equal(w.due.getTime(), new Date(2026, 11, 18, 23, 59).getTime());
  assert.equal(w.hasTime, false);
  w = extractWhen('submit by 20th dec', sent);
  assert.equal(w.due.getDate(), 20); assert.equal(w.due.getMonth(), 11);
  w = extractWhen('see you at 17:30', sent);
  assert.equal(w.due.getTime(), new Date(2026, 11, 16, 17, 30).getTime());
  w = extractWhen('see you at 8am', sent);                      // already past today, so tomorrow
  assert.equal(w.due.getTime(), new Date(2026, 11, 17, 8, 0).getTime());
  w = extractWhen('class on wednesday 2pm', sent);               // same weekday, time still ahead
  assert.equal(w.due.getTime(), new Date(2026, 11, 16, 14, 0).getTime());
  w = extractWhen('the lecture is next wednesday', sent);        // "next" skips today
  assert.equal(w.due.getTime(), new Date(2026, 11, 23, 23, 59).getTime());
  // not plans
  assert.equal(extractWhen('lol today was crazy', sent), null);
  assert.equal(extractWhen('I sat down and cried', sent), null);
  assert.equal(extractWhen('we wed in june', sent), null);
  assert.equal(extractWhen('no times here', sent), null);
}

// ── a message that @mentions you says so once ──
{
  const m = msg('a', '@Grace please check');
  const r = run([m]);
  assert.deepEqual(keys(r.items[0]).filter(k => k === 'mention' || k === 'named'), ['mention']);
  assert.equal(r.counts.high + r.counts.med + r.counts.low, r.counts.flagged);   // levels always add up
}

// ── name matching ──
{
  assert.equal(namesYou('@Grace see this', ME.name).at, true);
  assert.equal(namesYou('Grace, can you send it?', ME.name, { askingSomething: true }).plain, true);
  assert.equal(namesYou('by the grace of God', ME.name, { askingSomething: true }).plain, false);
  assert.equal(namesYou('Grace is coming', ME.name).plain, false);   // mentioned, but not addressed
}

// ── priority levels and reasons ──
{
  const msgs = [
    msg('a', 'good morning everyone'),
    msg('b', 'lol'),
    msg('a', 'Grace, did you get the notes?'),
    msg('c', 'Exam is tomorrow 9am, venue is Hall B'),
    msg('c', 'Assignment due on friday'),
    msg('b', 'check this https://example.com/post'),
    msg('a', 'photo from the trip', { kind: 'image', attachment: { path: 'x' } }),
    msg('b', 'meeting last week was fun'),
    msg('d', 'whoever sees this, @everyone please confirm'),
  ];
  const r = run(msgs);
  const by = body => r.items.find(i => i.body.startsWith(body));
  assert.equal(by('Grace, did').level, 'high');
  assert.ok(keys(by('Grace, did')).includes('named'));
  assert.equal(by('Exam is tomorrow').level, 'high');          // within 48 h
  assert.equal(by('Exam is tomorrow').due.state, 'soon');
  assert.equal(by('Assignment due').level, 'med');             // friday 23:59 is ~62 h away: later, not urgent
  assert.equal(by('Assignment due').due.state, 'later');
  assert.equal(by('check this').level, 'low');
  assert.ok(keys(by('check this')).includes('link'));
  assert.equal(by('photo from').level, 'low');
  assert.equal(by('whoever sees').level, 'med');               // @everyone + request
  assert.equal(by('good morning'), undefined);                 // chit-chat is never listed
  assert.equal(by('lol'), undefined);
  assert.equal(by('meeting last week'), undefined);            // event word but no date: not a plan
  // sorted: high first
  assert.deepEqual(r.items.map(i => i.level).join(), [...r.items.map(i => i.level)].sort((a, b) => ['high', 'med', 'low'].indexOf(a) - ['high', 'med', 'low'].indexOf(b)).join());
  assert.equal(r.counts.high, 2);
  assert.equal(r.counts.deadlines, 2);
  assert.equal(r.counts.canWait, r.counts.fromOthers - r.counts.flagged);
  assert.equal(r.upcoming[0].body.startsWith('Exam'), true);   // soonest deadline first
  assert.equal(headline(r.counts), '2 high priority · 2 due');
}

// ── mentions table, replies, polls ──
{
  const mine = msg('me', 'I will bring the projector');
  const a = msg('a', 'thanks!', { reply_to: mine.id });
  const b = msg('b', 'see the slides');
  const c = msg('c', 'vote on the venue', { kind: 'poll' });
  const d = msg('d', 'any news on the other thing', { reply_to: 'old-msg' });
  const r = run([mine, a, b, c, d], {
    mentioned: new Set([b.id]), openPolls: new Set([c.id]), authors: new Map([['old-msg', 'me']]),
  });
  const k = id => keys(r.items.find(i => i.m.id === id));
  assert.deepEqual(k(a.id).slice(0, 1), ['reply']);            // replied to you
  assert.deepEqual(k(b.id), ['mention']);                      // from the mentions table
  assert.ok(k(c.id).includes('poll'));
  assert.ok(k(d.id).includes('reply'));                        // reply target outside the window, resolved via authors
  assert.equal(r.items.every(i => i.m.sender_id !== 'me'), true);
}

// ── already dealt with ──
{
  const q = msg('a', '@Grace can you send the notes?');
  const mineReply = msg('me', 'sent', { reply_to: q.id });
  let r = run([q, mineReply]);
  assert.equal(r.items.length, 0);
  assert.equal(r.counts.handled, 1);                           // counted, not listed

  // tick it off
  const q2 = msg('a', '@Grace deadline is tomorrow 3pm');
  r = run([q2], { done: new Set([q2.id]) });
  assert.equal(r.items.length, 0);
  assert.equal(r.counts.ticked, 1);

  // a reply from you clears the "needs you" part but a file on the same message stays
  const f = msg('a', '@Grace here is the file', { kind: 'document', attachment: { path: 'p' } });
  const rep = msg('me', 'got it', { reply_to: f.id });
  r = run([f, rep]);
  assert.equal(r.items.length, 1);
  assert.deepEqual(keys(r.items[0]), ['file']);
  assert.equal(r.items[0].waiting, false);
}

// ── DMs: a question to you is high priority, and speaking after it clears it ──
{
  const q = msg('a', 'are you coming tonight?');
  const r = analyze({ msgs: [q], me: ME, chatType: 'dm', now: NOW });
  assert.equal(r.items[0].level, 'high');
  assert.equal(r.items[0].waiting, true);
  const answered = analyze({ msgs: [q, msg('me', 'yes')], me: ME, chatType: 'dm', now: NOW });
  assert.equal(answered.items.length, 0);
  assert.equal(answered.counts.handled, 1);
}

// ── deadlines that already passed drop to low and are not "upcoming" ──
{
  const old = { ...msg('a', 'submit by 14 dec'), created_at: new Date(2026, 11, 10, 9).toISOString() };
  const r = run([old]);
  assert.equal(r.items[0].level, 'low');
  assert.equal(r.items[0].due.state, 'passed');
  assert.equal(r.counts.deadlines, 0);
}

// ── system, deleted and hidden messages never count ──
{
  const r = run([msg('a', 'x', { kind: 'system' }), msg('a', 'urgent!!', { deleted_all: true }), msg('a', 'urgent!!', { hiddenLocal: true })]);
  assert.equal(r.items.length, 0);
  assert.equal(r.counts.fromOthers, 0);
}

console.log('highlights: all assertions passed');
