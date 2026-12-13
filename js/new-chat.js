/* The "New chat" sheet body: same sheet language as forward / call details
   (sheets.css). With nothing typed it lists the people you already talk to
   instead of an empty box; typing searches after a short pause, and a slow
   answer can never overwrite a newer one (the old inline handler fired an RPC
   per keystroke and let replies land out of order).

   Kept free of app state and network code so it can be tested on its own:
     recents  [{ userId, name, photo }]   shown while the field is empty
     search   async q => [{ id, display_name, about, photo_url, blocked }]
     onOpen   userId => void              a row was chosen
     onError  err => void                 a search failed (optional)          */
import { h, clear, initials, iconEl } from './util.js';

export const SEARCH_DELAY = 180;

export function newChatView({ recents = [], search, onOpen, onError = () => {} }) {
  const face = (name, photo) => h('span', { class: 'nc-av' }, photo ? h('img', { src: photo, alt: '' }) : initials(name));
  const list = h('div', { class: 'nc-list', role: 'list', 'aria-live': 'polite' });
  const input = h('input', {
    type: 'search', placeholder: 'Name or email', 'aria-label': 'Find someone by name or email',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go',
  });
  const clearBtn = h('button', { class: 'nc-clear', type: 'button', 'aria-label': 'Clear search' }, iconEl('x', 12));
  clearBtn.hidden = true;

  let opened = false;
  const choose = userId => { if (opened) return; opened = true; onOpen(userId); };

  const row = (i, name, sub, photo, userId, tag) => {
    const el = h('button', { class: 'nc-row', type: 'button', role: 'listitem', onclick: () => choose(userId) },
      face(name, photo),
      h('span', { class: 'nc-txt' },
        h('span', { class: 'nc-name' }, name),
        sub && h('span', { class: 'nc-sub' }, sub)),
      tag && h('span', { class: 'nc-tag' }, tag));
    el.style.setProperty('--i', Math.min(i, 8));
    return el;
  };
  const note = (title, body, icon) => h('div', { class: 'nc-empty' },
    h('span', { class: 'nc-empty-ico', 'aria-hidden': 'true' }, iconEl(icon, 20)),
    h('p', { class: 'nc-empty-t' }, title),
    h('p', { class: 'nc-empty-s' }, body));

  const paintRecent = () => {
    clear(list);
    if (!recents.length) return list.append(note('Start a conversation', 'Search by name, or enter the full email address of someone on STAY.', 'search'));
    list.append(h('p', { class: 'nc-label' }, 'Recent'),
      ...recents.map((r, i) => row(i, r.name, null, r.photo, r.userId)));
  };
  const paintResults = (rows, q) => {
    clear(list);
    if (!rows.length) return list.append(note('No one found', `Nothing for \u201c${q}\u201d. Check the spelling, or try their full email.`, 'search'));
    list.append(...rows.map((r, i) => row(i, r.display_name, r.about, r.photo_url, r.id, r.blocked ? 'Blocked' : null)));
  };

  let seq = 0, timer = 0;
  const run = async q => {
    const mine = ++seq;
    try {
      const rows = await search(q);
      if (mine === seq) paintResults(rows, q);
    } catch (e) { if (mine === seq) onError(e); }
  };
  const onInput = () => {
    clearTimeout(timer);
    clearBtn.hidden = !input.value;
    const q = input.value.trim();
    if (!q) { seq++; return paintRecent(); }
    timer = setTimeout(() => run(q), SEARCH_DELAY);
  };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('.nc-row')?.click(); } });
  clearBtn.onclick = () => { input.value = ''; onInput(); input.focus(); };

  const el = h('div', { class: 'nc' },
    h('div', { class: 'nc-head' },
      h('h3', { class: 'display' }, 'New chat'),
      h('p', { class: 'nc-lede' }, 'Message anyone on STAY')),
    h('label', { class: 'nc-search' }, iconEl('search', 17), input, clearBtn),
    list);
  paintRecent();
  return { el, input, list };
}
