// The four tabs of the side panel (#89): Create, Discover, Saved and Pedal.
// The tab state logic is pure (tested in tests/tabs.test.js); initTabs wires it
// to the page. The tab is remembered in localStorage, never in the address: the
// hash belongs to share links (#73), whose format must stay stable.

export const TABS = ['create', 'discover', 'saved', 'pedal'];
export const DEFAULT_TAB = 'create';
const TAB_KEY = 'bassfxgen.tab';

// A tab name from storage or elsewhere; anything unknown is the default tab.
export function normaliseTab(value) {
  return TABS.includes(value) ? value : DEFAULT_TAB;
}

// The tab a key press moves to (ARIA tabs pattern: arrows wrap round, Home and
// End go to the ends). null for any other key.
export function tabForKey(current, key) {
  const i = TABS.indexOf(normaliseTab(current));
  switch (key) {
    case 'ArrowRight': return TABS.at((i + 1) % TABS.length);
    case 'ArrowLeft': return TABS.at((i - 1 + TABS.length) % TABS.length);
    case 'Home': return TABS.at(0);
    case 'End': return TABS.at(-1);
    default: return null;
  }
}

function loadTab() {
  try {
    return normaliseTab(localStorage.getItem(TAB_KEY));
  } catch {
    return DEFAULT_TAB;
  }
}

function saveTab(tab) {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    // Not remembered; the tabs still work for this visit.
  }
}

// Wires the tab buttons (#tab-<name>) to their panels (#panel-<name>).
// onChange(tab) runs after every switch. Returns { show(tab, { focus }), current() }.
export function initTabs({ onChange = () => {} } = {}) {
  const buttons = new Map(TABS.map((t) => [t, document.getElementById(`tab-${t}`)]));
  const panels = new Map(TABS.map((t) => [t, document.getElementById(`panel-${t}`)]));
  let current = null;

  function show(tab, { focus = false, remember = true } = {}) {
    tab = normaliseTab(tab);
    for (const t of TABS) {
      const on = t === tab;
      const button = buttons.get(t);
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
      panels.get(t).hidden = !on;
    }
    document.body.dataset.tab = tab;
    if (focus) buttons.get(tab).focus();
    if (remember) saveTab(tab);
    const changed = tab !== current;
    current = tab;
    if (changed) onChange(tab);
  }

  for (const [tab, button] of buttons) {
    button.addEventListener('click', () => show(tab));
    button.addEventListener('keydown', (event) => {
      const next = tabForKey(tab, event.key);
      if (!next) return;
      event.preventDefault();
      show(next, { focus: true });
    });
  }

  show(loadTab(), { remember: false });
  return { show, current: () => current };
}
