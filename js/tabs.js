// The section buttons and the Pedal side bar (#89, #124, editor layout #152).
// Create, Tones, Discover and Saved are sections of the side panel, picked from the
// buttons in the top bar. The Pedal (MIDI) tools live in a side bar that opens
// from the Pedal button (or Send to pedal) and leaves the recipe in view.
// The state logic is pure (tested in tests/tabs.test.js); initTabs wires it to
// the page. The section is remembered in localStorage, never in the address:
// the hash belongs to share links (#73), whose format must stay stable.

export const TABS = ['create', 'tones', 'discover', 'saved'];
export const DEFAULT_TAB = 'create';
export const TAB_LABELS = { create: 'Create', tones: 'Tones', discover: 'Discover', saved: 'Saved' };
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

// Wires the section buttons (nav.sections [data-tab]), the section panels
// (#panel-<name>) and the side bar (#pedal-bar, its close button
// #pedal-bar-close and any [data-open="pedal"] button on the page).
// Left and Right arrows move between the section buttons (same wrap-round
// rules as menuIndexForKey). onChange(tab) runs after every section switch.
// Returns { show(tab, { remember }), current(), openPedal(), closePedal(), pedalOpen() }.
export function initTabs({ onChange = () => {} } = {}) {
  const items = [...document.querySelectorAll('nav.sections [data-tab]')];
  const panels = new Map(TABS.map((t) => [t, document.getElementById(`panel-${t}`)]));
  const bar = document.getElementById('pedal-bar');
  const barClose = document.getElementById('pedal-bar-close');
  const pedalButtons = [...document.querySelectorAll('[data-open="pedal"]')];
  let current = null;
  let returnFocus = null;

  // --- Sections ---

  for (const item of items) {
    item.addEventListener('click', () => show(item.dataset.tab));
    item.addEventListener('keydown', (event) => {
      const key = { ArrowRight: 'ArrowDown', ArrowLeft: 'ArrowUp' }[event.key] ?? event.key;
      const next = menuIndexForKey(items.indexOf(item), items.length, key);
      if (next === null) return;
      event.preventDefault();
      items[next].focus();
    });
  }

  function show(tab, { remember = true } = {}) {
    tab = normaliseTab(tab);
    for (const t of TABS) panels.get(t).hidden = t !== tab;
    for (const item of items) {
      if (item.dataset.tab === tab) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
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
    if (focusWasInside) (returnFocus?.isConnected ? returnFocus : pedalButtons[0])?.focus();
  }

  for (const button of pedalButtons) {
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
  const wide = window.matchMedia?.('(min-width: 1280px)').matches ?? false;
  setPedal(wide && normalisePedalBar(load(PEDAL_BAR_KEY)), { remember: false });
  return { show, current: () => current, openPedal, closePedal, pedalOpen: () => !bar.hidden };
}
