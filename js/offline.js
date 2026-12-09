// Registers the service worker (sw.js) that keeps a copy of the app for use
// with no network (#129). Loaded by every page. Does nothing on file:// or in
// a browser without service workers (Firefox private windows, for example).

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
