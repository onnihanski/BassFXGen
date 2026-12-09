// Service worker: lets the app open and work with no network (#129).
//
// Strategy: network first. While online every request goes to the network
// with `cache: 'no-cache'` (always revalidated, so a normal reload shows a new
// deploy without a hard reload), and the answer is stored. The stored copy is
// only used when the network fails or takes longer than NETWORK_TIMEOUT_MS.
//
// On install every file in precache.json is stored, so parts of the app that
// were never opened online (Listen worklets, calibrate.html, ...) also work
// offline. tests/precache.test.js fails if a file is missing from that list.
//
// Only same-origin GET requests are handled; giscus and the GitHub API go
// straight to the network.

const CACHE = 'bassfxgen-v1'; // change only when the caching code itself changes
const NETWORK_TIMEOUT_MS = 5000;
const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000;
const REFRESH_KEY = '__bassfxgen_refreshed_at';

async function precacheFiles() {
  const response = await fetch('precache.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`precache.json: HTTP ${response.status}`);
  const { files } = await response.json();
  return files.map((file) => new URL(file, self.registration.scope).href);
}

// Fetches every listed file and stores it. All or nothing: a missing file
// fails the whole install (or refresh), so a half-built offline copy is never
// left behind as the only one.
async function storeAll() {
  const urls = await precacheFiles();
  const responses = await Promise.all(urls.map(async (url) => {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return [url, response];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
  await cache.put(REFRESH_KEY, new Response(String(Date.now())));
}

// Brings files that weren't opened lately up to date, at most once a day.
async function refreshIfDue() {
  const cache = await caches.open(CACHE);
  const stamp = await cache.match(REFRESH_KEY);
  const last = stamp ? Number(await stamp.text()) : 0;
  if (Date.now() - last < REFRESH_EVERY_MS) return;
  await storeAll();
}

self.addEventListener('install', (event) => {
  event.waitUntil(storeAll().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('bassfxgen-') && name !== CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'refresh') event.waitUntil(refreshIfDue().catch(() => {}));
});

// The cache key: the address without its query (the hash never reaches here).
function keyOf(request) {
  const url = new URL(request.url);
  url.search = '';
  return url.href;
}

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(keyOf(request));
  if (hit) return hit;
  // An address the app never stored (a typo, an old bookmark): show the app.
  if (request.mode === 'navigate') return cache.match(new URL('index.html', self.registration.scope).href);
  return undefined;
}

async function networkFirst(request) {
  const network = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
    .then(async (response) => {
      if (response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put(keyOf(request), response.clone());
      }
      return response;
    });
  const slow = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, 'timeout'));
  try {
    const first = await Promise.race([network, slow]);
    if (first !== 'timeout') return first;
    return (await fromCache(request)) ?? await network;
  } catch (error) {
    const cached = await fromCache(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (!request.url.startsWith(self.registration.scope)) return;
  if (request.headers.has('range')) return;
  event.respondWith(networkFirst(request));
});
