// STAY staff console (/admin). A client only: every permission check lives in the
// database (supabase/migrations/20261218_moderation.sql), so opening this page
// without a staff role gets you nothing.
//
// Everything that comes from users (report reasons, names, message text) is put on
// the page with textContent, never innerHTML, so a hostile report can't run script
// in a moderator's session.
import { initDb, sb, rpc } from './db.js';

const $ = s => document.querySelector(s);
const PAGE = 50;

/* ── tiny DOM helper (text only) ──────────────────────────────────── */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(4)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
// replaceChildren() does not flatten arrays or skip null, so everything goes through this.
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(4).filter(k => k !== null && k !== undefined && k !== false));
const when = d => (d ? new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const nameOf = (n, id) => n || (id ? `User ${String(id).slice(0, 8)}` : 'Deleted account');
const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
const fail = e => {
  console.error(e);
  const m = String(e?.message || e || '');
  toast(/not allowed|42501/.test(m) ? 'You do not have permission for that.' : (m || 'Something went wrong.'), true);
};

function gate(text, linkHref, linkText) {
  $('#console').hidden = true;
  const g = $('#gate');
  g.hidden = false; fill(g, h('p', {}, text), linkHref ? h('p', {}, h('a', { href: linkHref }, linkText)) : null);
}

/* ── dialogs ──────────────────────────────────────────────────────── */
const sheet = () => $('#sheet');
function openSheet(...nodes) {
  const s = sheet();
  fill(s, ...nodes);
  if (!s.open) s.showModal();
}
const closeSheet = () => { if (sheet().open) sheet().close(); };

/* Form dialog. fields: [{ name, label, type: 'textarea' | 'select', options: [[value, label]], required, minLength }] */
function askForm({ title, intro, fields, confirm, danger }) {
  return new Promise(resolve => {
    const inputs = {};
    const err = h('p', { class: 'meta', style: 'color:var(--danger)' });
    const form = h('form', { method: 'dialog' },
      h('h2', {}, title), intro ? h('p', { class: 'meta' }, intro) : null,
      ...fields.flatMap(f => {
        const el = f.type === 'select'
          ? h('select', { name: f.name }, f.options.map(([v, l]) => h('option', { value: v }, l)))
          : h('textarea', { name: f.name, placeholder: f.placeholder || '', maxlength: 500 });
        inputs[f.name] = el;
        return [h('label', {}, f.label), el];
      }),
      err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { closeSheet(); resolve(null); } }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'submit' }, confirm)));
    form.onsubmit = e => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        const v = inputs[f.name].value.trim();
        if (f.required && v.length < (f.minLength || 1)) { err.textContent = `${f.label}: at least ${f.minLength || 1} characters.`; return; }
        out[f.name] = v;
      }
      closeSheet(); resolve(out);
    };
    sheet().oncancel = () => resolve(null);
    openSheet(form);
  });
}

/* ── actions ──────────────────────────────────────────────────────── */
const DURATIONS = [['24', '24 hours'], ['72', '3 days'], ['168', '7 days'], ['720', '30 days']];

async function suspend(userId, name, reportId, after) {
  const v = await askForm({
    title: `Suspend ${name}`,
    intro: 'They are signed out everywhere and cannot sign in or send messages until it ends. Nothing is deleted.',
    fields: [
      { name: 'hours', label: 'For how long', type: 'select', options: role === 'admin' ? [...DURATIONS, ['', 'Until I restore them']] : DURATIONS },
      { name: 'reason', label: 'Reason (kept in the audit log)', type: 'textarea', required: true, minLength: 5 },
    ],
    confirm: 'Suspend account', danger: true,
  });
  if (!v) return;
  try {
    await rpc('admin_sanction_user', { p_user: userId, p_kind: 'suspension', p_reason: v.reason, p_hours: v.hours ? Number(v.hours) : null, p_report: reportId || null });
    toast('Account suspended.'); after?.();
  } catch (e) { fail(e); }
}
async function ban(userId, name, reportId, after) {
  const v = await askForm({
    title: `Ban ${name}`,
    intro: 'Permanent. They are signed out everywhere and cannot sign in. Only an admin can undo it.',
    fields: [{ name: 'reason', label: 'Reason (kept in the audit log)', type: 'textarea', required: true, minLength: 5 }],
    confirm: 'Ban account', danger: true,
  });
  if (!v) return;
  try {
    await rpc('admin_sanction_user', { p_user: userId, p_kind: 'ban', p_reason: v.reason, p_hours: null, p_report: reportId || null });
    toast('Account banned.'); after?.();
  } catch (e) { fail(e); }
}
async function restore(userId, name, after) {
  const v = await askForm({
    title: `Restore ${name}`,
    intro: 'Lifts the suspension or ban. The account, chats and messages come back exactly as they were.',
    fields: [{ name: 'note', label: 'Why (kept in the audit log)', type: 'textarea', required: true, minLength: 5 }],
    confirm: 'Restore account',
  });
  if (!v) return;
  try { await rpc('admin_restore_user', { p_user: userId, p_note: v.note }); toast('Account restored.'); after?.(); } catch (e) { fail(e); }
}
async function dismiss(reportId, after) {
  const v = await askForm({
    title: 'Dismiss report', intro: 'No action will be taken against the reported user.',
    fields: [{ name: 'note', label: 'Note (optional)', type: 'textarea' }], confirm: 'Dismiss',
  });
  if (!v) return;
  try { await rpc('admin_resolve_report', { p_report: reportId, p_status: 'dismissed', p_note: v.note || null }); toast('Report dismissed.'); after?.(); } catch (e) { fail(e); }
}

/* ── user sheet ───────────────────────────────────────────────────── */
async function showUser(id) {
  let u;
  try { u = await rpc('admin_user_overview', { p_user: id }); } catch (e) { return fail(e); }
  const name = nameOf(u.display_name, u.id);
  const a = u.active_sanction;
  const refresh = () => { showUser(id); if (state.tab === 'reports') loadReports(true); };
  openSheet(
    h('h2', {}, name),
    a ? h('p', {}, h('span', { class: 'badge bad' }, a.kind === 'ban' ? 'Banned' : 'Suspended'),
        ' ', h('span', { class: 'meta' }, a.expires_at ? `until ${when(a.expires_at)}` : 'until restored')) : h('p', {}, h('span', { class: 'badge ok' }, 'In good standing')),
    h('dl', { class: 'kv' },
      h('dt', {}, 'Email'), h('dd', {}, u.email || '—'),
      h('dt', {}, 'Phone'), h('dd', {}, u.phone || '—'),
      h('dt', {}, 'Joined'), h('dd', {}, when(u.created_at)),
      h('dt', {}, 'Last sign-in'), h('dd', {}, when(u.last_sign_in_at)),
      h('dt', {}, 'Reported'), h('dd', {}, `${plural(u.reports_against, 'time')} · filed ${u.reports_filed}`),
      h('dt', {}, 'User ID'), h('dd', {}, u.id)),
    u.is_staff ? h('p', { class: 'meta' }, 'Staff account. It cannot be suspended or banned.') : h('div', { class: 'actions' },
      a ? (role === 'admin' ? h('button', { class: 'btn primary', onclick: () => restore(id, name, refresh) }, 'Restore account') : h('p', { class: 'meta' }, 'Only an admin can restore this account.'))
        : [h('button', { class: 'btn danger', onclick: () => suspend(id, name, null, refresh) }, 'Suspend…'),
           role === 'admin' ? h('button', { class: 'btn danger', onclick: () => ban(id, name, null, refresh) }, 'Ban…') : null]),
    h('h3', {}, 'Sanction history'),
    u.sanctions.length ? u.sanctions.map(s => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('strong', {}, s.kind === 'ban' ? 'Ban' : 'Suspension'), h('span', { class: 'meta' }, when(s.created_at))),
      h('div', { class: 'reason' }, s.reason),
      h('div', { class: 'meta' }, s.lifted_at ? `Lifted ${when(s.lifted_at)}${s.lift_note ? ': ' + s.lift_note : ''}` : (s.expires_at ? `Ends ${when(s.expires_at)}` : 'Active until restored')))) : h('p', { class: 'meta' }, 'None.'),
    h('h3', {}, 'Reports against this user'),
    u.recent_reports.length ? u.recent_reports.map(r => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('span', { class: 'badge' }, r.status), h('span', { class: 'meta' }, when(r.created_at))),
      h('div', { class: 'reason' }, r.reason))) : h('p', { class: 'meta' }, 'None.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: closeSheet }, 'Close')));
}

/* ── reports tab ──────────────────────────────────────────────────── */
let role = null;
const state = { tab: 'reports', status: 'open', reports: [], more: false };

function reportCard(r) {
  const who = nameOf(r.user_name, r.user_id);
  const after = () => loadReports(true);
  return h('article', { class: 'card' },
    h('div', { class: 'row' },
      h('span', {}, h('button', { class: 'link', disabled: !r.user_id, onclick: () => showUser(r.user_id) }, h('strong', {}, who)),
        r.user_sanctioned ? [' ', h('span', { class: 'badge bad' }, 'Sanctioned')] : null),
      h('span', { class: 'meta' }, when(r.created_at))),
    h('div', { class: 'meta' }, `Reported by ${nameOf(r.reporter_name, r.reporter_id)} · ${plural(r.user_open_reports, 'open report')} · ${r.user_total_reports} total against this user`),
    h('div', { class: 'reason' }, r.reason),
    r.message_excerpt ? h('div', { class: 'quote' }, r.message_excerpt)
      : r.message_encrypted ? h('div', { class: 'quote note' }, 'Reported message is end-to-end encrypted. STAY cannot read it.')
      : r.message_id ? h('div', { class: 'quote note' }, r.message_kind && r.message_kind !== 'text' ? `Reported message is a ${r.message_kind} message.` : 'Reported message is no longer available.') : null,
    r.status !== 'open' ? h('div', { class: 'meta' }, `${r.status === 'actioned' ? 'Action taken' : 'Dismissed'} ${when(r.reviewed_at)}${r.resolution_note ? ': ' + r.resolution_note : ''}`) : null,
    r.status === 'open' && r.user_id ? h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => dismiss(r.id, after) }, 'Dismiss'),
      h('button', { class: 'btn danger', onclick: () => suspend(r.user_id, who, r.id, after) }, 'Suspend…'),
      role === 'admin' ? h('button', { class: 'btn danger', onclick: () => ban(r.user_id, who, r.id, after) }, 'Ban…') : null) : null);
}

async function loadReports(reset) {
  const view = $('#view');
  try {
    const before = !reset && state.reports.length ? state.reports[state.reports.length - 1].created_at : null;
    const rows = await rpc('admin_list_reports', { p_status: state.status, p_limit: PAGE, p_before: before });
    state.reports = reset ? rows : state.reports.concat(rows);
    state.more = rows.length === PAGE;
  } catch (e) { return fail(e); }
  if (state.tab !== 'reports') return;
  fill(view, 
    h('div', { class: 'chips' }, [['open', 'Open'], ['actioned', 'Action taken'], ['dismissed', 'Dismissed'], ['all', 'All']].map(([v, l]) =>
      h('button', { class: 'chip', 'aria-pressed': String(state.status === v), onclick: () => { state.status = v; loadReports(true); } }, l))),
    state.reports.length ? state.reports.map(reportCard) : h('div', { class: 'empty' }, state.status === 'open' ? 'No open reports. All clear.' : 'Nothing here.'),
    state.more ? h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => loadReports(false) }, 'Load more')) : null);
}

/* ── users tab ────────────────────────────────────────────────────── */
function usersView() {
  const list = h('div');
  let timer;
  const search = h('input', { type: 'search', placeholder: 'Search by name, email, phone or user ID', autocomplete: 'off', 'aria-label': 'Search users' });
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (search.value.trim().length < 3) return fill(list, h('p', { class: 'meta' }, 'Type at least 3 characters.'));
      try {
        const rows = await rpc('admin_find_users', { p_query: search.value });
        fill(list, rows.length ? rows.map(u => h('div', { class: 'card' },
          h('div', { class: 'row' },
            h('button', { class: 'link', onclick: () => showUser(u.id) }, h('strong', {}, nameOf(u.display_name, u.id))),
            u.sanctioned ? h('span', { class: 'badge bad' }, 'Sanctioned') : null),
          h('div', { class: 'meta' }, [u.email, u.phone].filter(Boolean).join(' · ') || u.id))) : h('div', { class: 'empty' }, 'No matching users.'));
      } catch (e) { fail(e); }
    }, 300);
  });
  fill($('#view'), search, h('div', { style: 'height:12px' }), list);
}

/* ── audit tab (admins) ───────────────────────────────────────────── */
const LABEL = { suspension: 'Suspended', ban: 'Banned', restore: 'Restored', report_dismissed: 'Dismissed report', report_actioned: 'Closed report' };
async function auditView() {
  try {
    const rows = await rpc('admin_audit_log', { p_limit: 200 });
    fill($('#view'), rows.length ? rows.map(l => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('strong', {}, LABEL[l.action] || l.action), h('span', { class: 'meta' }, when(l.at))),
      h('div', { class: 'meta' }, `${nameOf(l.actor_name, l.actor_id)}${l.target_user ? ' → ' + nameOf(l.target_name, l.target_user) : ''}`),
      l.detail?.reason || l.detail?.note ? h('div', { class: 'reason' }, l.detail.reason || l.detail.note) : null)) : h('div', { class: 'empty' }, 'No actions yet.'));
  } catch (e) { fail(e); }
}

/* ── shell ────────────────────────────────────────────────────────── */
function selectTab(tab) {
  state.tab = tab;
  [...$('#tabs').children].forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  if (tab === 'reports') loadReports(true); else if (tab === 'users') usersView(); else auditView();
}

async function boot() {
  const client = await initDb();
  if (!client) return gate('STAY could not connect to its database.');
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return gate('Sign in to STAY first, then open this page again.', '/', 'Go to STAY');
  try { role = await rpc('admin_whoami'); } catch (e) { console.error(e); return gate('Could not check your access. Try again.'); }
  if (!role) return gate('This page is for STAY staff only.', '/', 'Back to STAY');

  $('#gate').hidden = true; $('#console').hidden = false;
  const who = $('#who'); who.hidden = false; who.textContent = role === 'admin' ? 'Admin' : 'Moderator';
  const tabs = [['reports', 'Reports'], ['users', 'Users'], ...(role === 'admin' ? [['audit', 'Audit log']] : [])];
  fill($('#tabs'), tabs.map(([k, l]) => h('button', { role: 'tab', 'data-tab': k, onclick: () => selectTab(k) }, l)));
  selectTab('reports');
}

boot().catch(e => { console.error(e); gate('Something went wrong loading this page.'); });
