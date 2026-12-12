// Pop menus (attach, chat menu, long-press) end in a centred Cancel row, as in
// the original Wisp. popMenu() in util.js normally renders one (.pop-cancel,
// styled in reference-ui.css); this only steps in when a menu shows up without
// it, so the row is there either way and never doubled.
const close = menu => {
  const scrim = menu.closest('.pop-scrim');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  if (scrim?.isConnected) scrim.click();
};

function ensureCancel(menu) {
  if (menu.querySelector('.pop-cancel')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pop-cancel';
  b.textContent = 'Cancel';
  b.addEventListener('click', e => { e.stopPropagation(); close(menu); });
  menu.append(b);
}

new MutationObserver(list => {
  for (const m of list) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches?.('.pop-menu')) ensureCancel(n);
    else n.querySelectorAll?.('.pop-menu').forEach(ensureCancel);
  }
}).observe(document.body, { childList: true, subtree: true });
