/* Phone sign-up and sign-in. A password is still required: it protects the
   encryption key. The SMS code only proves the number belongs to you. */
import { sb } from './db.js';
import { $, h, modal, closeModal, toast } from './util.js';

const DIAL = ('AF93 AL355 DZ213 AS1684 AD376 AO244 AI1264 AG1268 AR54 AM374 AW297 AU61 AT43 AZ994 BS1242 BH973 BD880 BB1246 BY375 BE32 BZ501 BJ229 ' +
  'BM1441 BT975 BO591 BA387 BW267 BR55 VG1284 BN673 BG359 BF226 BI257 KH855 CM237 CA1 CV238 KY1345 CF236 TD235 CL56 CN86 CO57 KM269 CG242 CD243 CK682 ' +
  'CR506 CI225 HR385 CU53 CW599 CY357 CZ420 DK45 DJ253 DM1767 DO1809 EC593 EG20 SV503 GQ240 ER291 EE372 SZ268 ET251 FK500 FO298 FJ679 FI358 FR33 ' +
  'GF594 PF689 GA241 GM220 GE995 DE49 GH233 GI350 GR30 GL299 GD1473 GP590 GU1671 GT502 GN224 GW245 GY592 HT509 HN504 HK852 HU36 IS354 IN91 ID62 ' +
  'IR98 IQ964 IE353 IL972 IT39 JM1876 JP81 JO962 KZ7 KE254 KI686 KW965 KG996 LA856 LV371 LB961 LS266 LR231 LY218 LI423 LT370 LU352 MO853 MG261 ' +
  'MW265 MY60 MV960 ML223 MT356 MH692 MQ596 MR222 MU230 MX52 FM691 MD373 MC377 MN976 ME382 MS1664 MA212 MZ258 MM95 NA264 NR674 NP977 NL31 NC687 ' +
  'NZ64 NI505 NE227 NG234 NU683 KP850 MK389 MP1670 NO47 OM968 PK92 PW680 PS970 PA507 PG675 PY595 PE51 PH63 PL48 PT351 PR1787 QA974 RE262 RO40 RU7 ' +
  'RW250 KN1869 LC1758 VC1784 WS685 SM378 ST239 SA966 SN221 RS381 SC248 SL232 SG65 SX1721 SK421 SI386 SB677 SO252 ZA27 KR82 SS211 ES34 LK94 SD249 ' +
  'SR597 SE46 CH41 SY963 TW886 TJ992 TZ255 TH66 TL670 TG228 TO676 TT1868 TN216 TR90 TM993 TC1649 TV688 UG256 UA380 AE971 GB44 US1 UY598 UZ998 ' +
  'VU678 VE58 VN84 VI1340 YE967 ZM260 ZW263').split(' ').map(x => [x.slice(0, 2), x.slice(2)]);

const names = new Intl.DisplayNames(['en'], { type: 'region' });
const flag = c => String.fromCodePoint(...[...c].map(l => 127397 + l.charCodeAt(0)));

/* E.164: +, country code, then the number without its leading zero. */
export function toE164(code, raw) {
  const typed = raw.replace(/[^\d+]/g, '');
  const full = typed.startsWith('+') ? typed : '+' + code + typed.replace(/^0+/, '');
  return /^\+[1-9]\d{7,14}$/.test(full) ? full : null;
}

export function mountPhoneAuth() {
  for (const form of [$('#form-in'), $('#form-up')]) {
    const email = form.elements.email, emailLabel = email.closest('label');
    const country = h('select', { name: 'country', 'aria-label': 'Country code' },
      DIAL.map(([c, d]) => [names.of(c), c, d]).sort((a, b) => a[0].localeCompare(b[0]))
        .map(([n, c, d]) => h('option', { value: d, selected: c === 'UG' }, `${flag(c)} ${n} +${d}`)));
    const number = h('input', { type: 'tel', name: 'phone', placeholder: 'Phone number', autocomplete: 'tel-national' });
    const phoneLabel = h('label', { class: 'phone-field' }, 'Phone number',
      h('span', { class: 'phone-row' }, country, h('span', { class: 'field' }, number)));
    const swap = h('button', { type: 'button', class: 'link-btn' });
    const use = phone => {
      form.dataset.method = phone ? 'phone' : 'email';
      phoneLabel.hidden = !phone; emailLabel.hidden = phone;
      number.required = phone; email.required = !phone;
      swap.textContent = phone ? 'Use email instead' : 'Use phone number instead';
      const forgot = form.querySelector('#link-forgot');
      if (forgot) forgot.hidden = phone;   // reset is by email only
    };
    swap.onclick = () => use(form.dataset.method !== 'phone');
    emailLabel.after(phoneLabel);
    form.querySelector('button[type="submit"]').before(swap);
    use(false);
  }
}

/* What the form identifies the person by: { email } or { phone }. */
export function identity(form) {
  if (form.dataset.method !== 'phone') return { email: form.elements.email.value.trim() };
  return { phone: toE164(form.elements.country.value, form.elements.phone.value) };
}

export const resendCode = phone => sb.auth.resend({ type: 'sms', phone });

export function askCode(phone) {
  const code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6 });
  const note = h('p', { class: 'hint', role: 'status' }, `Enter the code sent to ${phone}.`);
  const verify = h('button', { class: 'btn primary', onclick: async () => {
    verify.disabled = true;
    const { error } = await sb.auth.verifyOtp({ phone, token: code.value.trim(), type: 'sms' });
    verify.disabled = false;
    if (error) note.textContent = error.message; else closeModal();
  } }, 'Verify');
  const again = h('button', { class: 'btn ghost', onclick: async () => {
    again.disabled = true;
    const { error } = await resendCode(phone);
    error ? note.textContent = error.message : toast('New code sent.');
    setTimeout(() => { again.disabled = false; }, 60e3);   // SMS costs money
  } }, 'Resend');
  modal(h('h3', { class: 'display' }, 'Verify your number'), note, h('label', {}, 'Verification code', code),
    h('div', { class: 'modal-actions' }, again, verify));
}
