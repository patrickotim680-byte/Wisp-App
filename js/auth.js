import { sb, rpc, sel, dropAll } from './db.js';
import { S } from './state.js';
import { $, $$, h, toast, oops, modal, closeModal, clear, paintIcons } from './util.js';
import { applySettings } from './theme.js';
import { unlockIdentity, createIdentity, forgetKeys } from './crypto.js';

const msg = (t, ok = false) => { const el = $('#auth-msg'); el.textContent = t; el.className = 'auth-msg' + (ok ? ' ok' : ''); };

/* Mark one field as the thing to fix: aria-invalid for assistive tech and the
   danger border (craft-floor-v2 styles [aria-invalid="true"]), focus so the
   caret lands there, and a one-shot listener that clears the flag the instant
   the person starts correcting it, so it never outlives the mistake. Passing
   no field clears every flag in the form — used at the top of each submit so a
   fresh attempt starts clean. */
function flagField(form, name) {
  $$('input', form).forEach(i => i.setAttribute('aria-invalid', 'false'));
  if (!name) return;
  const field = form.elements[name];
  if (!field) return;
  field.setAttribute('aria-invalid', 'true');
  field.focus();
  field.addEventListener('input', () => field.setAttribute('aria-invalid', 'false'), { once: true });
}

const AUTH_COPY = {
  in: { heading: 'Welcome back!', sub: 'Sign in to continue your conversations' },
  up: { heading: 'Create your account', sub: "Let's get you started" },
};

export function mountAuthUI() {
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

  $('#form-in').onsubmit = async e => {
    e.preventDefault();
    flagField(e.target);
    const f = new FormData(e.target);
    msg('Signing in…');
    const { error } = await sb.auth.signInWithPassword({
      email: f.get('email').trim(), password: f.get('password') });
    if (error) {
      // Supabase returns one opaque "Invalid login credentials" for a wrong
      // email and a wrong password alike, so there is no honest way to know
      // which is at fault. The password is the field people mistype and the
      // one they can retry without consequence, so that is where the caret
      // goes; an unconfirmed address is the other common case, named plainly.
      const unconfirmed = /confirm|verify/i.test(error.message);
      flagField(e.target, unconfirmed ? 'email' : 'password');
      return msg(error.message);
    }
    sessionStorage.setItem('wisp.pw', f.get('password'));   // kept in memory for key unwrap only
    msg('');
  };

  $('#form-up').onsubmit = async e => {
    e.preventDefault();
    flagField(e.target);
    const f = new FormData(e.target);
    msg('Creating account…');
    const { data, error } = await sb.auth.signUp({
      email: f.get('email').trim(), password: f.get('password'),
      options: { data: { display_name: f.get('display_name') }, emailRedirectTo: location.origin },
    });
    if (error) {
      // Point at the field the message is actually about: password-strength
      // rejections at the password, everything else (taken/invalid address)
      // at the email.
      const pw = /password/i.test(error.message);
      flagField(e.target, pw ? 'password' : 'email');
      return msg(error.message);
    }
    sessionStorage.setItem('wisp.pw', f.get('password'));
    if (!data.session) msg('Check your inbox to verify the address, then sign in.', true);
  };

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
  let [profile] = await sel('profiles', { eq: { id: user.id } });
  if (!profile) {   // handles the rare case where the signup trigger ran late
    await sb.from('profiles').insert({ id: user.id, email: user.email, display_name: user.email.split('@')[0] });
    [profile] = await sel('profiles', { eq: { id: user.id } });
  }
  let [settings] = await sel('user_settings', { eq: { user_id: user.id } });
  if (!settings) { await sb.from('user_settings').insert({ user_id: user.id }); [settings] = await sel('user_settings', { eq: { user_id: user.id } }); }
  S.me = profile; S.settings = settings;
  applySettings();
  return profile;
}

/* Two-step verification: a PIN layered on top of the password, checked in SQL
   with bcrypt. It gates the UI on this device; it is not a second factor for
   the Supabase session itself (documented in the README). */
export async function twoStepGate() {
  if (!S.settings?.two_step_pin) return true;
  return new Promise(res => {
    const wrap = $('#lock');
    let pin = '', busy = false, typing = false;
    const dots = h('div', { class: 'lock-dots', 'aria-hidden': 'true' });
    const err = h('p', { class: 'lock-err', role: 'alert' });
    // Only for PINs containing letters or symbols; the keypad covers digits.
    const text = h('input', { class: 'lock-text', type: 'password', autocomplete: 'off', 'aria-label': 'PIN', hidden: true });
    const paint = () => {
      clear(dots).append(...Array.from({ length: Math.max(4, pin.length) }, (_, n) => h('i', { class: n < pin.length ? 'on' : '' })));
      ok.disabled = !pin || busy;
    };
    const press = d => { if (busy) return; pin += d; err.textContent = ''; paint(); };
    const erase = () => { if (busy) return; pin = pin.slice(0, -1); paint(); };
    const submit = async () => {
      if (!pin || busy) return;
      busy = true; paint();
      try {
        if (await rpc('verify_two_step_pin', { p_pin: pin })) {
          removeEventListener('keydown', onKey);
          wrap.hidden = true; clear(wrap); res(true); return;
        }
        err.textContent = 'Wrong PIN. Try again.';
      } catch (e) {
        console.error('PIN check failed', e);
        err.textContent = `Couldn\u2019t check the PIN: ${e?.message || 'network error'}`;
      }
      busy = false; pin = ''; text.value = ''; paint();
    };
    const key = (label, fn, props = {}) => h('button', { type: 'button', onclick: fn, ...props }, label);
    const ok = key('OK', submit, { class: 'lock-fn' });
    const pad = h('div', { class: 'lock-pad' },
      ...'123456789'.split('').map(d => key(d, () => press(d))),
      key('\u232b', erase, { class: 'lock-fn', 'aria-label': 'Delete' }), key('0', () => press('0')), ok);
    const alt = key('Use keyboard', () => {
      if (typing) return submit();
      typing = true; pin = ''; paint();
      text.hidden = false; pad.hidden = true; dots.hidden = true; alt.textContent = 'Unlock'; text.focus();
    }, { class: 'lock-alt' });
    text.addEventListener('input', () => { pin = text.value; err.textContent = ''; });
    const onKey = e => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (!typing && /^\d$/.test(e.key)) press(e.key);
      else if (!typing && e.key === 'Backspace') erase();
    };
    addEventListener('keydown', onKey);
    wrap.className = 'lock';
    clear(wrap).append(h('div', { class: 'lock-box' },
      h('h1', {}, 'Enter Passcode'), dots, text, err, pad, alt));
    paint();
    wrap.hidden = false;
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
      h('p', { class: 'hint' }, 'Your private key is wrapped with your password. It never leaves this device unwrapped.'),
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
