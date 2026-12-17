/* Details screen for chats: contacts (1:1) and groups share one look.
   Built to match the design: back + Close, centred avatar with online dot,
   one pill of quick actions, then two plain cards ("This contact", "This chat").

   Sizes are written in "u", one design pixel of a 942px-wide artboard, so the
   whole screen keeps its proportions at any panel width (see .cx-page). */
import { sb, rpc, sel, ins, upd, del } from './db.js';
import { S, person } from './state.js';
import { h, toast, oops, modal, closeModal, confirmBox, promptBox, popMenu, copyText, avatarData, lastSeenText } from './util.js';
import { openSide, openPhotoViewer, openProfileCard, openChatStyle, sharedMedia, openChatInfo } from './panels.js';
import { MOTION, ensureMotion, enter, stagger, leave, swapText, whenAttached } from './motion.js';

const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  video: '<rect x="2.5" y="6" width="13" height="12" rx="3"/><path d="M15.5 10.5 21.5 7v10l-6-3.5"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.6-2-.5-1.2.3-2.5 1.7-2.5H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="M21 16l-5-5-9 9"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  report: '<path d="M12 3C7 3 3 6.6 3 11c0 2 .9 3.8 2.3 5.2L4 21l4.6-2c1 .3 2.2.5 3.4.5 5 0 9-3.6 9-8s-4-8.5-9-8.5z"/><path d="M12 7.5v4.5M12 15v.1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  dots: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a6.5 6.5 0 0 1 13 0v1"/><path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14a6.5 6.5 0 0 1 3.5 5.5V20"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  print: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>',
};
const ico = (name, cls = 'cx-ico') => h('span', {
  class: cls, 'aria-hidden': 'true',
  html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`,
});

/* ── styles ─────────────────────────────────────────────────────────── */
const U = n => `calc(var(--u)*${n})`;
const CSS = `
.side:has(> .cx){padding:0;background:#fff}
[data-theme="dark"] .side:has(> .cx){background:#000}
@media (max-width:899px){.side:has(> .cx){position:fixed;inset:0;z-index:30;overflow-y:auto;border:0}}
.cx{--cx-bg:#fff;--cx-ink:#0b0b0b;--cx-sub:#666;--cx-label:#555;--cx-line:#e5e5e5;--cx-fill:#f2f2f2;--cx-soft:#f7f7f7;
  --cx-track:#e4e4e4;--cx-on:#06c167;--cx-online:#0f8a1f;
  container-type:inline-size;min-height:100%;background:var(--cx-bg);color:var(--cx-ink);
  font-family:var(--r-font,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif);-webkit-tap-highlight-color:transparent}
[data-theme="dark"] .cx{--cx-bg:#000;--cx-ink:#f5f5f5;--cx-sub:#a3a3a3;--cx-label:#b3b3b3;--cx-line:#2a2a2a;--cx-fill:#1a1a1a;
  --cx-soft:#0f0f0f;--cx-track:#333;--cx-online:#3ddc84}
.cx-page{--u:calc(min(100cqw,480px)/942);box-sizing:border-box;width:100%;max-width:480px;margin:0 auto;
  padding:calc(env(safe-area-inset-top,0px) + ${U(24)}) ${U(38)} calc(env(safe-area-inset-bottom,0px) + ${U(70)})}
:where(.cx) button{font:inherit;color:inherit;border:0;background:none;padding:0;margin:0;cursor:pointer}

.cx-top{position:relative;z-index:2;display:flex;align-items:flex-start;justify-content:space-between;height:${U(84)}}
.cx-round,.cx-close{display:grid;place-items:center;background:var(--cx-soft)!important;border:1.5px solid var(--cx-line)!important;
  box-shadow:0 ${U(6)} ${U(18)} -${U(8)} rgb(20 24 60/.18)}
.cx-round{width:max(36px,${U(84)});height:max(36px,${U(84)});border-radius:50%}
.cx-round .cx-ico{width:max(18px,${U(34)});height:max(18px,${U(34)})}
.cx-round .cx-ico svg{stroke-width:2.6}
.cx-close{height:max(32px,${U(75)});padding:0 max(14px,${U(28)})!important;border-radius:99px;font-size:max(14px,${U(27)});font-weight:500}

.cx-hero{margin-top:-${U(50)};display:flex;flex-direction:column;align-items:center;text-align:center}
.cx-face{position:relative;display:block;width:${U(213)};height:${U(213)};box-sizing:border-box;padding:${U(9)}!important;
  border-radius:50%;border:1.5px solid var(--cx-line)!important;background:var(--cx-bg)!important}
.cx-face-in{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;overflow:hidden;
  background:#e7e7ec;color:#14141a;font-size:${U(112)};font-weight:500;line-height:1}
[data-theme="dark"] .cx-face-in{background:#222;color:#f5f5f5}
.cx-face-in img{width:100%;height:100%;object-fit:cover;display:block}
.cx-face i{position:absolute;right:${U(13)};bottom:${U(20)};width:${U(38)};height:${U(38)};box-sizing:border-box;
  border:${U(5)} solid var(--cx-bg);border-radius:50%;background:var(--cx-online)}
.cx-hero>.cx-face{align-self:center;margin-left:auto!important;margin-right:auto!important}
.cx-hero>.cx-status{align-self:stretch;justify-content:center}
.cx-name{margin-top:${U(22)};font-size:max(22px,${U(53)});line-height:1.15;font-weight:700;letter-spacing:-.01em}
.cx-status{margin-top:${U(8)};display:flex;align-items:center;gap:${U(10)};font-size:max(14px,${U(27)});font-weight:500}
.cx-status i{width:${U(17)};height:${U(17)};min-width:8px;min-height:8px;border-radius:50%;background:var(--cx-online)}
.cx-about{margin:${U(14)} 0 0;max-width:100%;font-size:max(14px,${U(28)});color:var(--cx-sub);overflow-wrap:anywhere}

.cx-acts{margin-top:${U(28)};display:grid;grid-template-columns:repeat(4,1fr);height:max(60px,${U(104)});
  border:1.5px solid var(--cx-line);border-radius:99px;background:var(--cx-bg)}
.cx-act{position:relative;display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:${U(6)}}
.cx-act + .cx-act::before{content:"";position:absolute;left:0;top:50%;height:${U(58)};width:1.5px;transform:translateY(-50%);background:var(--cx-line)}
.cx-act .cx-ico{width:max(22px,${U(40)});height:max(22px,${U(40)})}
.cx-act span:last-child{font-size:max(12px,${U(24)});font-weight:500}

.cx-title{margin:${U(46)} 0 ${U(12)} ${U(4)};font-size:max(14px,${U(29)});font-weight:500;color:var(--cx-label)}
.cx-card{border:1.5px solid var(--cx-line);border-radius:${U(48)};background:var(--cx-bg);overflow:hidden}
.cx-row{position:relative;display:flex;align-items:center;gap:${U(50)};box-sizing:border-box;width:100%;min-height:${U(90)};
  padding:${U(16)} ${U(23)} ${U(16)} ${U(40)}!important;text-align:left}
.cx-row + .cx-row::before{content:"";position:absolute;top:0;left:${U(134)};right:0;height:1.5px;background:var(--cx-line)}
.cx-row > .cx-ico{flex:none;width:max(22px,${U(44)});height:max(22px,${U(44)})}
.cx-text{flex:1;min-width:0}
.cx-text b{display:block;font-size:max(15px,${U(28)});font-weight:500;line-height:1.25}
.cx-text small{display:block;margin-top:${U(3)};font-size:max(12px,${U(21.5)});line-height:1.3;color:var(--cx-sub)}
.cx-go{flex:none;display:grid;place-items:center;color:var(--cx-ink)}
.cx-go .cx-ico{width:max(14px,${U(26)});height:max(14px,${U(26)})}
.cx-go svg{stroke-width:2.2}
.cx-row.is-tap:active{background:var(--cx-soft)!important}

.cx-pill{position:relative;flex:none;display:inline-flex!important;align-items:center;gap:${U(8)};
  height:max(30px,${U(58)});padding:0 max(14px,${U(26)})!important;border-radius:99px;background:var(--cx-fill)!important;
  font-size:max(13px,${U(27)});font-weight:500;white-space:nowrap}
.cx-pill.is-select{background:var(--cx-soft)!important;border:1.5px solid var(--cx-line)!important;padding-right:max(10px,${U(18)})!important}
.cx-pill .cx-ico{width:max(12px,${U(22)});height:max(12px,${U(22)})}
.cx-pill svg{stroke-width:2.4}
.cx-pill select{position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:16px;cursor:pointer}

.cx-switch{--sw:max(44px,${U(98)});position:relative;flex:none;width:var(--sw);height:calc(var(--sw)*.57);border-radius:99px;
  background:var(--cx-track)!important;transition:background-color var(--mo-base) var(--mo-ease)}
.cx-switch::after{content:"";position:absolute;top:calc(var(--sw)*.065);left:calc(var(--sw)*.065);width:calc(var(--sw)*.44);
  height:calc(var(--sw)*.44);border-radius:50%;background:#fff;box-shadow:0 1px 4px rgb(0 0 0/.28);
  transition:transform var(--mo-base) var(--mo-ease),width var(--mo-fast) var(--mo-ease)}
.cx-switch[aria-checked="true"]{background:var(--cx-on)!important}
.cx-switch[aria-checked="true"]::after{transform:translateX(calc(var(--sw)*.43))}
/* the thumb stretches a touch while pressed, keeping its far edge in place */
.cx-switch:active::after{width:calc(var(--sw)*.52)}
.cx-switch[aria-checked="true"]:active::after{transform:translateX(calc(var(--sw)*.35))}

.cx-titlerow{display:flex;align-items:center;justify-content:space-between;margin:${U(46)} 0 ${U(12)} ${U(4)}}
.cx-titlerow .cx-title{margin:0}
.cx-titlerow .cx-pill{height:max(28px,${U(52)})}
.cx-card.is-people .cx-row{gap:${U(28)};min-height:${U(104)}}
.cx-card.is-people .cx-row + .cx-row::before{left:${U(132)}}
.cx-av{flex:none;width:max(34px,${U(68)});height:max(34px,${U(68)});border-radius:50%;overflow:hidden;background:var(--cx-fill)!important}
.cx-av img{display:block;width:100%;height:100%;object-fit:cover}
.cx-dots{flex:none;display:grid;place-items:center;width:max(32px,${U(64)});height:max(32px,${U(64)});border-radius:50%;color:var(--cx-sub)}
.cx-dots .cx-ico{width:max(18px,${U(36)});height:max(18px,${U(36)})}
.cx-dots:active{background:var(--cx-fill)!important}

/* ── motion ── transforms and opacity only; the press states are the only
   thing that animates on interaction, so nothing here ever delays a tap */
.cx-round,.cx-close,.cx-act,.cx-face,.cx-pill,.cx-dots,.cx-av{
  transition:transform var(--mo-fast) var(--mo-ease),background-color var(--mo-fast) var(--mo-ease),opacity var(--mo-fast) var(--mo-ease)}
.cx-round:active,.cx-close:active,.cx-dots:active,.cx-av:active{transform:scale(.94)}
.cx-act:active{transform:scale(.96);opacity:.7}
.cx-face:active{transform:scale(.97)}
.cx-pill:active{transform:scale(.96)}
.cx-row{transition:background-color var(--mo-fast) var(--mo-ease)}
.cx-row:active,.cx-act:active{transition-delay:60ms}
.cx-row .cx-go{transition:transform var(--mo-base) var(--mo-ease)}
.cx-row.is-tap:active .cx-go{transform:translateX(${U(5)})}
.cx.is-enter .cx-face i,.cx.is-enter .cx-status i{animation:mo-pop var(--mo-base) var(--mo-ease-out) 280ms backwards}
`;

function ensureStyle() {
  ensureMotion();
  if (document.getElementById('cx-css')) return;
  const s = document.createElement('style');
  s.id = 'cx-css';
  s.textContent = CSS;
  document.head.append(s);
}

/* ── small builders ─────────────────────────────────────────────────── */
const row = (icon, label, note, control, onTap) => {
  const props = { class: 'cx-row' + (onTap ? ' is-tap' : '') };
  if (onTap) { props.type = 'button'; props.onclick = onTap; }
  return h(onTap ? 'button' : 'div', props,
    ico(icon),
    h('div', { class: 'cx-text' }, h('b', {}, label), note && h('small', {}, note)),
    control);
};

const go = () => h('span', { class: 'cx-go' }, ico('chev'));

/* fn(next) may return false to say "nothing changed" (e.g. a cancelled PIN) */
const toggle = (on, fn, label) => {
  const b = h('button', { class: 'cx-switch', type: 'button', role: 'switch', 'aria-label': label, 'aria-checked': String(!!on) });
  b.onclick = async () => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(next));
    try {
      if (await fn(next) === false) b.setAttribute('aria-checked', String(!next));
    } catch (e) { oops(e); b.setAttribute('aria-checked', String(!next)); }
  };
  return b;
};

/* a pill that shows the current choice and opens the native picker */
const choice = (current, options, label, onPick) => {
  const text = h('span', {}, (options.find(([v]) => v === current) || options[0])[1]);
  const select = h('select', {
    'aria-label': label,
    onchange: async e => {
      const prev = current, v = e.target.value;
      current = v;
      swapText(text, options.find(([o]) => o === v)[1]);
      try { await onPick(v); } catch (err) {
        oops(err); current = prev; e.target.value = prev;
        swapText(text, options.find(([o]) => o === prev)[1]);
      }
    },
  }, options.map(([v, l]) => h('option', { value: v, selected: v === current }, l)));
  return h('span', { class: 'cx-pill is-select' }, text, ico('chev'), select);
};

const DISAPPEAR = [['0', 'Off'], ['3600', '1 hour'], ['86400', '24 hours'], ['604800', '7 days'], ['7776000', '90 days']];
const NOTIFY = [['all', 'All messages'], ['mentions', 'Mentions only'], ['none', 'Nothing']];

const topBar = () => {
  // slide the panel out (~180ms), then hand over to the normal close
  const close = e => leave(e.currentTarget.closest('.side') || e.currentTarget.closest('.cx'), () => openSide(null));
  return h('div', { class: 'cx-top' },
    h('button', { class: 'cx-round', type: 'button', 'aria-label': 'Back', onclick: close }, ico('back')),
    h('button', { class: 'cx-close', type: 'button', onclick: close }, 'Close'));
};

const heroBlock = ({ photo, name, online, status, about }) => {
  const letter = ([...name.trim()][0] || '?').toUpperCase();
  return h('section', { class: 'cx-hero' },
    h('button', {
      class: 'cx-face', type: 'button', title: photo ? 'View photo' : 'No photo set', 'aria-label': 'Photo',
      onclick: () => photo ? openPhotoViewer(photo, name) : toast('No photo has been set for this chat.'),
    }, h('span', { class: 'cx-face-in' }, photo ? h('img', { src: photo, alt: '' }) : letter), online && h('i', {})),
    h('b', { class: 'cx-name' }, name),
    status && h('div', { class: 'cx-status' }, online ? 'Online' : status),
    about && h('p', { class: 'cx-about' }, about));
};

const actionBar = c => {
  const acts = [
    c.type !== 'broadcast' && ['call', 'Voice', async () => (await import('./calls.js')).startCall('audio')],
    c.type !== 'broadcast' && ['video', 'Video', async () => (await import('./calls.js')).startCall('video')],
    ['palette', 'Theme', openChatStyle],
    ['image', 'Media', sharedMedia],
  ].filter(Boolean);
  return h('div', { class: 'cx-acts', style: { gridTemplateColumns: `repeat(${acts.length},1fr)` } }, acts.map(([ic, label, fn]) =>
    h('button', { class: 'cx-act', type: 'button', onclick: fn }, ico(ic), h('span', {}, label))));
};

const ctxFor = c => {
  const meRow = S.members.find(m => m.user_id === S.me.id);
  const loadChats = async () => (await import('./chats.js')).loadChats();
  const setE2ee = async on => {
    if (on && !S.keys && !await (await import('./auth.js')).unlockKeysInteractive()) return;
    if (on) await (await import('./crypto.js')).chatKey(c.chat_id, S.members.map(m => m.user_id));
    await rpc('set_chat_e2ee', { p_chat: c.chat_id, p_on: on });
    c.e2ee = on;
    loadChats();
    toast(on ? 'New messages will be encrypted.' : 'Encryption off.');
    openChatInfo();
  };
  return { meRow, loadChats, setE2ee };
};

/* the "This chat" card is identical for contacts and groups */
const chatSection = (c, { meRow, loadChats, setE2ee }) => [
  h('h3', { class: 'cx-title' }, 'This chat'),
  h('div', { class: 'cx-card' },
    row('clock', 'Disappearing', 'Messages vanish after the time you set',
      choice(String(c.disappear_seconds || 0), DISAPPEAR, 'Disappearing messages', async v => {
        await rpc('set_disappearing', { p_chat: c.chat_id, p_seconds: +v });
        c.disappear_seconds = +v;
        loadChats();
      })),
    row('lock', 'Encryption',
      c.e2ee ? 'Messages and calls are end-to-end encrypted' : 'Tap to turn on end-to-end encryption', go(), () => modal(
        h('h3', { class: 'display' }, 'Encryption'),
        h('p', { class: 'hint' }, c.e2ee
          ? 'New messages in this chat are end-to-end encrypted. Older messages stay as they were.'
          : 'Turn on end-to-end encryption for new messages in this chat. Older messages stay as they were.'),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn primary', onclick: async () => { closeModal(); try { await setE2ee(!c.e2ee); } catch (err) { oops(err); } } },
            c.e2ee ? 'Turn off' : 'Turn on'),
          h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')))),
    row('bell', 'Notifications', 'Sound, previews, focus mode',
      choice(meRow?.notify_level || 'all', NOTIFY, 'Notifications', async v => {
        await sb.from('chat_members').update({ notify_level: v }).eq('chat_id', c.chat_id).eq('user_id', S.me.id);
        if (meRow) meRow.notify_level = v;
      })),
    S.folders?.length ? row('folder', 'Tab', null,
      choice(String(c.folder_id || ''), [['', 'None'], ...S.folders.map(f => [String(f.id), f.name])], 'Tab', async v => {
        await sb.from('chat_members').update({ folder_id: v || null }).eq('chat_id', c.chat_id).eq('user_id', S.me.id);
        c.folder_id = v || null;
        loadChats();
      })) : null,
    row('print', 'Chat lock', 'Lock this chat for extra privacy', toggle(c.locked, async on => {
      if (on) {
        const pin = await promptBox('Chat lock', { label: 'PIN', type: 'password', note: 'Asked once per session before this chat opens.' });
        if (!pin) return false;
        await rpc('set_chat_lock', { p_chat: c.chat_id, p_pin: pin });
      } else {
        await rpc('set_chat_lock', { p_chat: c.chat_id, p_pin: null });
      }
      c.locked = on;
      loadChats();
    }, 'Chat lock'))),
];


/* Opens the screen with a slide/fade, and staggers the sections in. When the
   screen is already showing (a re-render after a toggle, a rename, a block) it
   swaps in place with no animation, so editing never makes the page flash. */
function mount(page) {
  const root = h('div', { class: 'cx' }, page);
  const wasOpen = !!document.querySelector('.cx');
  openSide(root);
  if (wasOpen) return;
  root.classList.add('is-enter');
  setTimeout(() => root.classList.remove('is-enter'), 900);
  whenAttached(root, () => {
    enter(root.closest('.side') || root, { x: 18, y: 0, duration: MOTION.screen });
    stagger(page.children, { y: 8, step: 24, max: 6, delay: 40, duration: MOTION.base });
  });
}

/* ── contact (1:1) ──────────────────────────────────────────────────── */
export function openContactInfo(c, p) {
  if (!p) return openGroupInfo(c);
  ensureStyle();
  const ctx = ctxFor(c);
  const photo = c.icon_url || p.photo_url || null;
  const name = p.nickname || c.name || p.display_name || 'Chat';
  const status = lastSeenText(p) || '';
  const refreshPerson = async () => {
    const [fresh] = await rpc('people_info', { p_ids: [p.id] });
    if (fresh) S.people.set(p.id, fresh);
  };

  const page = h('div', { class: 'cx-page' },
    topBar(),
    heroBlock({ photo, name, online: /^online/i.test(status), status, about: p.about || 'Hey there, I am using STAY' }),
    actionBar(c),

    h('h3', { class: 'cx-title' }, 'This contact'),
    h('div', { class: 'cx-card' },
      row('person', 'Nickname', null, h('button', {
        class: 'cx-pill', type: 'button', onclick: async e => {
          e.stopPropagation();
          const v = await promptBox('Nickname', { value: p.nickname || '', note: 'Only you see it.' });
          if (v === null) return;
          try {
            await sb.from('contacts').upsert({ user_id: S.me.id, contact_id: p.id, nickname: v || null });
            await refreshPerson();
            toast('Saved');
            openChatInfo();
          } catch (err) { oops(err); }
        },
      }, p.nickname || 'Set')),
      row('star', 'Favourite', null, toggle(p.favorite, async v => {
        await sb.from('contacts').upsert({ user_id: S.me.id, contact_id: p.id, favorite: v });
        await refreshPerson();
      }, 'Favourite')),
      row('ban', p.blocked ? 'Unblock contact' : 'Block contact',
        p.blocked ? 'Allow this contact to message you' : 'Prevent this contact from messaging you', go(), async () => {
          try {
            if (p.blocked) {
              await del('blocks', { blocker_id: S.me.id, blocked_id: p.id });
              toast('Unblocked');
            } else if (await confirmBox(`Block ${p.display_name}?`,
              'Blocks are enforced in the database: neither side can insert messages into your shared chat.', 'Block')) {
              await rpc('block_user', { p_user: p.id });
              toast('Blocked');
            } else return;
            await refreshPerson();
            openChatInfo();
          } catch (err) { oops(err); }
        }),
      row('report', 'Report contact', 'Send this contact for moderation', go(), async () => {
        const why = await promptBox('Report user', { label: 'Reason' });
        if (!why) return;
        try { await ins('reports', { reporter_id: S.me.id, user_id: p.id, reason: why }); toast('Reported'); } catch (err) { oops(err); }
      })),

    ...chatSection(c, ctx));

  mount(page);
}

/* ── group / broadcast ──────────────────────────────────────────────── */
export async function openGroupInfo(c) {
  ensureStyle();
  const ctx = ctxFor(c);
  const iAmAdmin = ['owner', 'admin'].includes(ctx.meRow?.role);
  const { data: chatRow, error } = await sb.from('chats').select('*').eq('id', c.chat_id).single();
  if (error || !chatRow) return oops(error || new Error('Could not load this chat.'));

  const refreshMembers = async () => {
    S.members = await sel('chat_members', { select: '*', eq: { chat_id: c.chat_id } });
    openChatInfo();
  };
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  const run = fn => async (...a) => { try { await fn(...a); } catch (err) { oops(err); } };

  const memberMenu = (m, pp) => e => popMenu([
    { label: m.role === 'admin' ? 'Demote to member' : 'Make admin', icon: 'shield', onclick: run(async () => {
      await rpc('set_member_role', { p_chat: c.chat_id, p_user: m.user_id, p_role: m.role === 'admin' ? 'member' : 'admin' });
      await refreshMembers();
    }) },
    { label: 'View profile', icon: 'person', onclick: () => openProfileCard(m.user_id) },
    { label: 'Message directly', icon: 'chat', onclick: async () => (await import('./chats.js')).startDm(m.user_id) },
    { sep: true },
    { label: 'Remove from group', icon: 'trash', danger: true, onclick: run(async () => {
      await rpc('remove_member', { p_chat: c.chat_id, p_user: m.user_id });
      await refreshMembers();
    }) },
  ], { anchor: e.currentTarget, title: pp?.display_name || 'Member' });

  const memberRow = m => {
    const pp = person(m.user_id);
    const me = m.user_id === S.me.id;
    return h('div', { class: 'cx-row' },
      h('button', { class: 'cx-av', type: 'button', title: 'View profile', onclick: () => openProfileCard(m.user_id) },
        h('img', { src: pp?.photo_url || avatarData(pp?.display_name || '?'), alt: '' })),
      h('div', { class: 'cx-text' }, h('b', {}, me ? 'You' : (pp?.display_name || 'Unknown')),
        m.role !== 'member' && h('small', {}, cap(m.role))),
      iAmAdmin && !me && h('button', { class: 'cx-dots', type: 'button', 'aria-label': 'Member options', onclick: memberMenu(m, pp) }, ico('dots')));
  };

  const addMember = run(async () => {
    const q = await promptBox('Add member', { label: 'Search name or email' });
    if (!q) return;
    const rows = await rpc('search_people', { p_query: q });
    modal(h('h3', { class: 'display' }, 'Add to group'), h('div', { class: 'stack' },
      rows.map(r => h('button', {
        class: 'btn', onclick: run(async () => {
          closeModal();
          await ins('chat_members', { chat_id: c.chat_id, user_id: r.id });
          await ins('messages', { chat_id: c.chat_id, sender_id: S.me.id, kind: 'system', body: `${r.display_name} was added` });
          await refreshMembers();
        }),
      }, r.display_name))));
  });

  const perm = (key, label, opts) => choice(chatRow[key] || opts[0][0], opts, label, async v => {
    await upd('chats', { [key]: v }, { id: c.chat_id });
    chatRow[key] = v;
  });
  const EVERYONE = [['everyone', 'Everyone'], ['admins', 'Admins']];

  const page = h('div', { class: 'cx-page' },
    topBar(),
    heroBlock({
      photo: c.icon_url || null, name: c.name || 'Group', online: false,
      status: `${S.members.length} member${S.members.length === 1 ? '' : 's'}`, about: chatRow.description || '',
    }),
    actionBar(c),

    h('div', { class: 'cx-titlerow' },
      h('h3', { class: 'cx-title' }, 'Members'),
      iAmAdmin && h('button', { class: 'cx-pill', type: 'button', onclick: addMember }, 'Add')),
    h('div', { class: 'cx-card is-people' }, S.members.map(memberRow)),

    h('h3', { class: 'cx-title' }, 'Group settings'),
    h('div', { class: 'cx-card' },
      iAmAdmin && row('edit', 'Edit group info', 'Name and description', go(), run(async () => {
        const name = await promptBox('Group name', { value: chatRow.name || c.name || '' });
        if (!name) return;
        await upd('chats', { name }, { id: c.chat_id });
        c.name = name;
        toast('Renamed');
        ctx.loadChats();
        openChatInfo();
      })),
      row('link', 'Invite link', 'Share or revoke', go(), () => {
        const link = `${location.origin}/#join/${encodeURIComponent(chatRow.invite_code)}`;
        modal(h('h3', { class: 'display' }, 'Invite link'), h('code', {}, link),
          h('div', { class: 'modal-actions' },
            h('button', { class: 'btn', onclick: () => copyText(link) }, 'Copy'),
            iAmAdmin && h('button', { class: 'btn danger', onclick: run(async () => {
              await rpc('reset_invite', { p_chat: c.chat_id });
              closeModal();
              toast('Old link revoked');
            }) }, 'Reset link'),
            h('button', { class: 'btn ghost', onclick: closeModal }, 'Close')));
      }),
      iAmAdmin && row('person', 'Who can edit info', null, perm('perm_edit_info', 'Who can edit info', EVERYONE)),
      iAmAdmin && row('chat', 'Who can message', null, perm('perm_send', 'Who can message', [['everyone', 'Everyone'], ['admins', 'Admins only']])),
      iAmAdmin && row('users', 'Who can add members', null, perm('perm_add_members', 'Who can add members', EVERYONE))),

    ...chatSection(c, ctx));

  mount(page);
}
