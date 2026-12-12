// App lock that works with no network: PIN (salted PBKDF2) plus optional
// fingerprint (WebAuthn platform authenticator). It gates the screen only.
import { $, h, clear } from './util.js';

const KEY = 'wisp.lock';
export const localLock = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const store = v => localStorage.setItem(KEY, JSON.stringify(v));
export const clearLock = () => localStorage.removeItem(KEY);

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));

async function hash(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 200000 }, k, 256));
}
export async function saveLocalPin(pin) {
  const salt = random(16);
  store({ ...localLock(), salt: b64(salt), hash: await hash(pin, salt) });
}
const checkPin = async pin => { const l = localLock(); return await hash(pin, unb64(l.salt)) === l.hash; };

export async function fingerprintAvailable() {
  return !!window.PublicKeyCredential && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
}
export async function enableFingerprint(name) {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: random(32), rp: { name: 'Wisp' },
    user: { id: random(16), name, displayName: name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000,
  } });
  store({ ...localLock(), cred: b64(cred.rawId) });
}
export function disableFingerprint() { const l = localLock(); if (l) { delete l.cred; store(l); } }
async function askFingerprint() {
  await navigator.credentials.get({ publicKey: {
    challenge: random(32), userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: unb64(localLock().cred), transports: ['internal'] }],
  } });
}

let open = null;
/* verify(pin) defaults to the on-device hash. */
export function showLock(verify = checkPin) {
  if (open) return open;
  return (open = new Promise(res => {
    const wrap = $('#lock');
    const hasFinger = !!localLock()?.cred;
    let pin = '', busy = false, typing = false;
    const dots = h('div', { class: 'lock-dots', 'aria-hidden': 'true' });
    const err = h('p', { class: 'lock-err', role: 'alert' });
    const text = h('input', { class: 'lock-text', type: 'password', autocomplete: 'off', 'aria-label': 'PIN', hidden: true });
    const done = () => {
      removeEventListener('keydown', onKey);
      wrap.hidden = true; clear(wrap); open = null; res(true);
    };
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
        if (await verify(pin)) return done();
        err.textContent = 'Wrong PIN. Try again.';
      } catch (e) {
        err.textContent = `Couldn\u2019t check the PIN: ${e?.message || 'network error'}`;
      }
      busy = false; pin = ''; text.value = ''; paint();
    };
    const finger = async () => {
      try { await askFingerprint(); done(); }
      catch { err.textContent = 'Fingerprint not read. Try again or use your PIN.'; }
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
      if (e.key === 'Enter' && typing) { e.preventDefault(); submit(); }
      else if (!typing && /^\d$/.test(e.key)) press(e.key);
      else if (!typing && e.key === 'Backspace') erase();
    };
    addEventListener('keydown', onKey);
    wrap.className = 'lock';
    clear(wrap).append(h('div', { class: 'lock-box' },
      h('h1', {}, 'Enter Passcode'), dots, text, err, pad,
      hasFinger && key('Use fingerprint', finger, { class: 'lock-alt' }), alt));
    paint();
    wrap.hidden = false;
    if (hasFinger) finger();
  }));
}

/* Lock again after a minute in the background. */
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 60000 && localLock()) showLock();
});
