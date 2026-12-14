import { sb, rpc, sel, dropAll } from './db.js';
import { S } from './state.js';
import { $, $$, h, toast, oops, modal, closeModal, clear, paintIcons } from './util.js';
import { showLock, localLock, saveLocalPin, clearLock } from './lock.js';
import { applySettings } from './theme.js';
import { unlockIdentity, createIdentity, forgetKeys } from './crypto.js';
import { shake } from './motion.js';
import { mountPhoneAuth, identity, askCode, resendCode } from './phone.js';

const msg = (t, ok = false) => {
  const el = $('#auth-msg');
  el.textContent = t;
  // restart the CSS entrance each time, even for the same text twice in a row
  el.className = 'auth-msg' + (ok ? ' ok' : '');
  if (t && !ok) { void el.offsetWidth; }
};

/* While a request is in flight the button shimmers and cannot be hit twice.
   Returns the function that puts it back. */
function busy(form) {
  const b = form.querySelector('button[type="submit"]');
  b?.classList.add('is-busy');
  b?.setAttribute('aria-busy', 'true');
  // Progress is named on the button that was tapped, not in the error line.
  const span = b?.querySelector('span'), label = span?.textContent;
  const doing = { 'form-in': 'Signing in…', 'form-up': 'Creating account…' }[form.id];
  if (span && doing) span.textContent = doing;
  return () => { if (span) span.textContent = label; b?.classList.remove('is-busy'); b?.removeAttribute('aria-busy'); };
}
const withBusy = fn => async e => { const done = busy(e.target); try { return await fn(e); } finally { done(); } };

/* Mark one field as the thing to fix: aria-invalid for assistive tech and the
   danger border (craft-floor-v2 styles [aria-invalid="true"]), focus so the
   caret lands there, and a one-shot listener that clears the flag the instant
   the person starts correcting it, so it never outlives the mistake. Passing
   no field clears every flag in the form — used at the top of each submit so a
   fresh attempt starts clean. */
function flagField(form, name) {
  $$('input', form).forEach(i => { i.setAttribute('aria-invalid', 'false'); i.closest('.field')?.classList.remove('is-err'); });
  if (!name) return;
  const field = form.elements[name];
  if (!field) return;
  field.setAttribute('aria-invalid', 'true');
  field.focus();
  // The wrong field shakes its head, and the whole submit button gives a small
  // "nope" too, so the failure is felt even if the message is off-screen.
  const shell = field.closest('.field') || field;
  shell.classList.remove('is-err'); void shell.offsetWidth; shell.classList.add('is-err');
  shake(shell);
  const btn = form.querySelector('button[type="submit"]');
  if (btn) shake(btn, { distance: 6, duration: 420 });
  field.addEventListener('input', () => { field.setAttribute('aria-invalid', 'false'); shell.classList.remove('is-err'); }, { once: true });
}

const AUTH_COPY = {
  in: { heading: 'Welcome back!', sub: 'Sign in to continue your conversations' },
  up: { heading: 'Create your account', sub: "Let's get you started" },
};

export function mountAuthUI() {
  mountPhoneAuth();
  document.querySelectorAll('[data-authtab]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-authtab]').forEach(x => {
      const on = x === b;
      x.classList.toggle('is-on', on);
      // index.html marks these as role="tab"; keep assistive tech in step
      // with the visual state instead of announcing both as unselected.
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#form-in').hidden = b.dataset.authtab !== 'in';
    $('#form-up').hidden = b.dataset.authtab !== 'up';
    const copy = AUTH_COPY[b.dataset.authtab];
    $('#auth-heading').textContent = copy.heading;
    $('#auth-sub').textContent = copy.sub;
    msg('');
  });

  $$('.pw-eye').forEach(btn => btn.onclick = () => {
    const input = btn.previousElementSibling;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.innerHTML = `<span class="ico">${showing ? 'eye' : 'eye-off'}</span>`;
    btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    paintIcons(btn);
  });

  $('#form-in').onsubmit = withBusy(async e => {
    e.preventDefault();
    flagField(e.target);
    const f = new FormData(e.target);
    msg('');
    const id = identity(e.target);
    if ('phone' in id && !id.phone) { flagField(e.target, 'phone'); return msg('Enter a valid phone number.'); }
    sessionStorage.setItem('wisp.pw', f.get('password'));   // must be set before the app boots
    const { error } = await sb.auth.signInWithPassword({ ...id, password: f.get('password') });
    if (error) {
      sessionStorage.removeItem('wisp.pw');
      if (id.phone && /confirm/i.test(error.message)) {
        sessionStorage.setItem('wisp.pw', f.get('password'));
        await resendCode(id.phone);
        return askCode(id.phone);
      }
      // Supabase returns one opaque "Invalid login credentials" for a wrong
      // email and a wrong password alike, so there is no honest way to know
      // which is at fault. The password is the field people mistype and the
      // one they can retry without consequence, so that is where the caret
      // goes; an unconfirmed address is the other common case, named plainly.
      // A suspended or banned account (see supabase/migrations/20261218_moderation.sql).
      if (/banned/i.test(error.message)) return msg('This account has been suspended. Contact STAY support if you think this is a mistake.');
      const unconfirmed = /confirm|verify/i.test(error.message);
      flagField(e.target, unconfirmed ? 'email' : 'password');
      return msg(error.message);
    }
    msg('');
  });

  $('#form-up').onsubmit = withBusy(async e => {
    e.preventDefault();
    flagField(e.target);
    const f = new FormData(e.target);
    msg('');
    const id = identity(e.target);
    if ('phone' in id && !id.phone) { flagField(e.target, 'phone'); return msg('Enter a valid phone number.'); }
    sessionStorage.setItem('wisp.pw', f.get('password'));
    const { data, error } = await sb.auth.signUp({
      ...id, password: f.get('password'),
      options: { data: { display_name: f.get('display_name') }, emailRedirectTo: location.origin },
    });
    if (error) {
      // Point at the field the message is actually about: password-strength
      // rejections at the password, everything else (taken/invalid address)
      // at the email.
      const pw = /password/i.test(error.message);
      flagField(e.target, pw ? 'password' : id.phone ? 'phone' : 'email');
      return msg(error.message);
    }
    if (data.session) return;
    if (id.phone) askCode(id.phone);
    else msg('Check your inbox to verify the address, then sign in.', true);
  });

  $('#link-forgot').onclick = async () => {
    const email = new FormData($('#form-in')).get('email');
    if (!email) { flagField($('#form-in'), 'email'); return msg('Type your email above first.'); }
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + '/#reset' });
    msg(error ? error.message : 'Reset link sent.', !error);
  };

  if (location.hash.includes('reset') || location.hash.includes('type=recovery')) {
    setTimeout(async () => {
      const pw = await new Promise(res => {
        const i = h('input', { type: 'password', minlength: 8 });
        modal(h('h3', { class: 'display' }, 'Set a new password'), h('label', {}, 'New password', i),
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { closeModal(); res(i.value); } }, 'Save')));
      });
      if (pw) {
        const { error } = await sb.auth.updateUser({ password: pw });
        error ? oops(error) : toast('Password updated. Note: encrypted chats need their key re-created.');
      }
    }, 400);
  }
}

export async function loadMe() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  let [profile] = await sel('profiles', { select: 'id, display_name, photo_url, about, created_at, updated_at', eq: { id: user.id } });
  if (!profile) {   // handles the rare case where the signup trigger ran late
    await sb.from('profiles').insert({ id: user.id, email: user.email || null, display_name: user.user_metadata?.display_name || user.email?.split('@')[0] || 'New user' });
    [profile] = await sel('profiles', { select: 'id, display_name, photo_url, about, created_at, updated_at', eq: { id: user.id } });
  }
  let [settings] = await sel('user_settings', { eq: { user_id: user.id } });
  if (!settings) { await sb.from('user_settings').insert({ user_id: user.id }); [settings] = await sel('user_settings', { eq: { user_id: user.id } }); }
  S.me = profile; S.settings = settings;
  profile.email = user.email || null;
  S.phone = user.phone ? '+' + user.phone : null;   // private: kept out of profiles
  applySettings();
  return profile;
}

/* Two-step verification: a PIN layered on top of the password, checked in SQL
   with bcrypt. It gates the UI on this device; it is not a second factor for
   the Supabase session itself (documented in the README). */
/* Whether twoStepGate() is about to put a PIN screen up. The splash has to step
   aside for that screen, and only for that. */
export const gateNeedsPrompt = () => !!S.settings?.two_step_pin && !localLock()?.hash;

export async function twoStepGate() {
  if (!S.settings?.two_step_pin) { clearLock(); return true; }
  if (localLock()?.hash) return true; // already asked at boot, offline
  // First run on this device: check with the server once, then keep a local hash.
  return showLock(async pin => {
    const good = await rpc('verify_two_step_pin', { p_pin: pin });
    if (good) await saveLocalPin(pin);
    return good;
  });
}

export async function ensureKeys() {
  const pw = sessionStorage.getItem('wisp.pw');
  const ok = await unlockIdentity(pw);
  if (!ok) {
    // password not in this session (e.g. refreshed tab): ask only when needed
    S.keys = null;
  }
}
export async function unlockKeysInteractive() {
  const pw = await new Promise(res => {
    const i = h('input', { type: 'password' });
    modal(h('h3', { class: 'display' }, 'Unlock encryption key'),
      h('p', { class: 'hint' }, 'Your password locks your encryption key, so it never leaves this device unprotected.'),
      h('label', {}, 'Account password', i),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn ghost', onclick: () => { closeModal(); res(null); } }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { closeModal(); res(i.value); } }, 'Unlock')));
  });
  if (!pw) return false;
  sessionStorage.setItem('wisp.pw', pw);
  const ok = await unlockIdentity(pw);
  if (!ok) toast('Could not unwrap the key with that password.', true);
  return ok;
}
export async function initIdentity() {
  const pw = sessionStorage.getItem('wisp.pw');
  const { data } = await sb.from('user_keys').select('user_id').eq('user_id', S.me.id).maybeSingle();
  if (!data && pw) { try { await createIdentity(pw); } catch (e) { console.warn(e); } }
  else await ensureKeys();
}

/* Sessions / devices */
export async function signOut() {
  try { await rpc('go_offline'); } catch {}
  forgetKeys();
  sessionStorage.removeItem('wisp.pw');
  sessionStorage.removeItem('wisp.device');
  dropAll();
  clearLock(); localStorage.removeItem('wisp.snap');
  await sb.auth.signOut();
  location.reload();
}
export async function signOutEverywhere() {
  try { await rpc('go_offline'); } catch {}
  forgetKeys();
  sessionStorage.removeItem('wisp.device');
  await sb.auth.signOut({ scope: 'global' });
  location.reload();
}

let hb;
export function startPresence() {
  const beat = () => { if (document.visibilityState === 'visible') rpc('heartbeat').catch(() => {}); };
  // autoRefreshToken schedules its refresh with setTimeout, which browsers
  // throttle (or fully suspend) while a tab is backgrounded — a phone
  // screen locking or a tab sitting behind others for a while is normal,
  // everyday use, not an edge case. That timer can miss its window
  // entirely, leaving a stale access token in memory; the first request
  // made with it then gets rejected by any `to authenticated` RLS policy
  // (surfacing as a confusing "row-level security" error, not an auth
  // error, since the token still verifies — it's just for a session
  // Postgres no longer trusts the way the client thinks it does). Calling
  // getSession() on resume forces a check, and Supabase transparently
  // refreshes if the local session is expired, before anything else fires
  // an API call.
  const resumeSession = () => sb.auth.getSession().catch(() => {});
  beat();
  hb = setInterval(beat, 25000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { resumeSession(); beat(); }
    else rpc('go_offline').catch(() => {});
  });
  addEventListener('pagehide', () => { try { rpc('go_offline'); } catch {} });
}
export const stopPresence = () => clearInterval(hb);
