// The sections menu and the Pedal side bar (#89, #124).
// Create, Discover and Saved are sections of the side panel, picked from one
// menu button in the top bar. The Pedal (MIDI) tools live in a side bar that
// opens from the same menu (or the Pedal button) and leaves the recipe in view.
// The state logic is pure (tested in tests/tabs.test.js); initTabs wires it to
// the page. The section is remembered in localStorage, never in the address:
// the hash belongs to share links (#73), whose format must stay stable.

export const TABS = ['create', 'discover', 'saved'];
export const DEFAULT_TAB = 'create';
export const TAB_LABELS = { create: 'Create', discover: 'Discover', saved: 'Saved' };
const TAB_KEY = 'bassfxgen.tab';
const PEDAL_BAR_KEY = 'bassfxgen.pedalBar';

// A section name from storage or elsewhere; anything unknown is the default.
// 'pedal' (a tab before #124) also falls back: the pedal tools are a side bar now.
export function normaliseTab(value) {
  return TABS.includes(value) ? value : DEFAULT_TAB;
}

// The menu item a key press moves focus to, by index in a list of `count`
// items (ARIA menu pattern: arrows wrap round, Home and End go to the ends).
// null for any other key.
export function menuIndexForKey(index, count, key) {
  switch (key) {
    case 'ArrowDown': return (index + 1) % count;
    case 'ArrowUp': return (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

// A stored side bar state: open only if it was saved as open.
export function normalisePedalBar(value) {
  return value === 'open';
}

function load(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; the menu still works for this visit.
  }
}

// Wires the menu (#section-menu-button, #section-menu with
// [data-tab] items and a [data-open="pedal"] item), the section panels
// (#panel-<name>) and the side bar (#pedal-bar, its close button
// #pedal-bar-close and any [data-open="pedal"] button on the page).
// onChange(tab) runs after every section switch.
// Returns { show(tab, { remember }), current(), openPedal(), closePedal(), pedalOpen() }.
export function initTabs({ onChange = () => {} } = {}) {
  const menuButton = document.getElementById('section-menu-button');
  const menuLabel = document.getElementById('section-menu-label');
  const menu = document.getElementById('section-menu');
  const items = [...menu.querySelectorAll('[role^="menuitem"]')];
  const panels = new Map(TABS.map((t) => [t, document.getElementById(`panel-${t}`)]));
  const bar = document.getElementById('pedal-bar');
  const barClose = document.getElementById('pedal-bar-close');
  const pedalButtons = [...document.querySelectorAll('[data-open="pedal"]')];
  let current = null;
  let returnFocus = null;

  // --- The menu ---

  function openMenu({ focusIndex = null } = {}) {
    menu.hidden = false;
    menuButton.setAttribute('aria-expanded', 'true');
    const index = focusIndex ?? Math.max(0, items.findIndex((item) => item.dataset.tab === current));
    items[index]?.focus();
  }

  function closeMenu({ focusButton = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    menuButton.setAttribute('aria-expanded', 'false');
    if (focusButton) menuButton.focus();
  }

  menuButton.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  menuButton.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openMenu({ focusIndex: event.key === 'ArrowUp' ? items.length - 1 : null });
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu({ focusButton: true });
      return;
    }
    if (event.key === 'Tab') {
      closeMenu();
      return;
    }
    const next = menuIndexForKey(items.indexOf(document.activeElement), items.length, event.key);
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  });
  for (const item of items) {
    item.addEventListener('click', () => {
      closeMenu({ focusButton: !item.dataset.open });
      if (item.dataset.tab) show(item.dataset.tab);
      else if (item.dataset.open === 'pedal') openPedal();
    });
  }
  // A click anywhere else closes the menu.
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
  });

  // --- Sections ---

  function show(tab, { remember = true } = {}) {
    tab = normaliseTab(tab);
    for (const t of TABS) panels.get(t).hidden = t !== tab;
    for (const item of items) {
      if (item.dataset.tab) item.setAttribute('aria-checked', String(item.dataset.tab === tab));
    }
    menuLabel.textContent = TAB_LABELS[tab];
    document.body.dataset.tab = tab;
    if (remember) save(TAB_KEY, tab);
    const changed = tab !== current;
    current = tab;
    if (changed) onChange(tab);
  }

  // --- The Pedal side bar ---

  function setPedal(open, { remember = true } = {}) {
    bar.hidden = !open;
    document.body.classList.toggle('pedal-open', open);
    for (const button of pedalButtons) button.setAttribute('aria-expanded', String(open));
    if (remember) save(PEDAL_BAR_KEY, open ? 'open' : 'closed');
  }

  function openPedal() {
    returnFocus = document.activeElement !== document.body ? document.activeElement : null;
    setPedal(true);
    barClose.focus();
  }

  function closePedal() {
    if (bar.hidden) return;
    const focusWasInside = bar.contains(document.activeElement);
    setPedal(false);
    if (focusWasInside) (returnFocus?.isConnected && !menu.contains(returnFocus) ? returnFocus : menuButton).focus();
  }

  for (const button of pedalButtons) {
    if (menu.contains(button)) continue; // the menu item is wired above
    button.addEventListener('click', () => (bar.hidden ? openPedal() : closePedal()));
  }
  barClose.addEventListener('click', closePedal);
  bar.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePedal();
    }
  });

  show(load(TAB_KEY), { remember: false });
  // Reopened on load only where it sits beside the recipe; on smaller screens
  // it would cover the page you came for.
  const wide = window.matchMedia?.('(min-width: 1100px)').matches ?? false;
  setPedal(wide && normalisePedalBar(load(PEDAL_BAR_KEY)), { remember: false });
  return { show, current: () => current, openPedal, closePedal, pedalOpen: () => !bar.hidden };
}
