/* Application shell only. Personal records stay in browser storage, never in this cache. */
const BASE = new URL('./', self.location.href);
const PREFIX = `yanli-${BASE.pathname}-`;
const CACHE = `${PREFIX}2.0.0`;
const FILES = ['./', './index.html', './styles.css?v=2.0.0', './app.js?v=2.0.0', './core.js?v=2.0.0', './seeds.js?v=2.0.0', './pwa.js?v=2.0.0', './manifest.webmanifest', './assets/icon.svg', './assets/icon-192.png', './assets/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(new URL(file, BASE), { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return;
  // A daily data publication does not require a new application shell version.
  // Prefer the network; retain the last successful public catalog for offline reading.
  const dataFile = ['./data/catalog.json', './data/updates.json'].find(file => new URL(file, BASE).pathname === url.pathname);
  if (dataFile) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const key = new URL(dataFile, BASE);
      try {
        const response = await fetch(req);
        if (response.ok) {
          try { await cache.put(key, response.clone()); } catch (_) { /* Reading still works when cache storage is full. */ }
          return response;
        }
      } catch (_) { /* Last verified response remains usable offline. */ }
      return (await cache.match(key)) || Response.error();
    })());
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(req);
        if (response.ok) return response;
      } catch (_) { /* Use the previously downloaded app shell. */ }
      const cached = await (await caches.open(CACHE)).match(new URL('./index.html', BASE));
      return cached || Response.error();
    })());
    return;
  }
  const known = FILES.some((file) => new URL(file, BASE).href === url.href);
  if (!known) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    return cached || fetch(req);
  })());
});
