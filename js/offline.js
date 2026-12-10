// Offline support (#129, #136). Loaded by every page.
// - Registers the service worker (sw.js) that keeps a copy of the app.
// - Shows an "Offline" chip while the browser has no network.
// - Elements marked data-needs-network (gallery submit, likes, comments) say
//   "needs a connection" instead of failing when pressed offline.
// - askPersistentStorage(): asks the browser not to clear saved favourites.
// Does nothing on file:// or in a browser without service workers
// (Firefox private windows, for example).

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url));
      // Ask the worker to refresh files that weren't opened lately (at most once a day).
      (registration.active ?? navigator.serviceWorker.controller)?.postMessage('refresh');
    } catch (error) {
      console.warn('Offline support is not available:', error);
    }
  });
}

export const OFFLINE_TEXT = 'Offline: the app works, but the gallery, likes and comments need a connection.';
export const NEEDS_NETWORK_TEXT = 'This needs a connection. Try again when you are online.';

let chip = null;
let resetTimer = 0;

function showChip(text) {
  if (!chip) {
    chip = document.createElement('p');
    chip.className = 'offline-chip';
    chip.setAttribute('role', 'status');
    document.body.append(chip);
  }
  chip.textContent = text;
  chip.hidden = false;
}

function updateNetworkState() {
  const offline = navigator.onLine === false;
  document.documentElement.dataset.network = offline ? 'offline' : 'online';
  if (offline) showChip(OFFLINE_TEXT);
  else if (chip) chip.hidden = true;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('online', updateNetworkState);
  window.addEventListener('offline', updateNetworkState);
  if (document.body) updateNetworkState();
  else document.addEventListener('DOMContentLoaded', updateNetworkState);

  // Capture phase, so it runs before the element's own click handler.
  document.addEventListener('click', (event) => {
    if (navigator.onLine !== false) return;
    if (!event.target.closest?.('[data-needs-network]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showChip(NEEDS_NETWORK_TEXT);
    clearTimeout(resetTimer);
    resetTimer = setTimeout(updateNetworkState, 4000);
  }, true);
}

const PERSIST_ASKED_KEY = 'bassfxgen.persistAsked';

// Asks once for persistent storage, so the browser doesn't clear favourites
// when space runs low. Called after the first favourite is saved, not on load,
// because Firefox shows a permission question for it.
export async function askPersistentStorage() {
  try {
    if (!navigator.storage?.persist || localStorage.getItem(PERSIST_ASKED_KEY)) return;
    localStorage.setItem(PERSIST_ASKED_KEY, '1');
    if (await navigator.storage.persisted()) return;
    await navigator.storage.persist();
  } catch {
    // Storage blocked or not supported: favourites still save as before.
  }
}
