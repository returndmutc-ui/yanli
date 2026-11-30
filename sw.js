/* Application shell only. Personal records stay in browser storage, never in this cache. */
const BASE = new URL('./', self.location.href);
const PREFIX = `yanli-${BASE.pathname}-`;
const CACHE = `${PREFIX}1.0.2`;
const FILES = ['./', './index.html', './styles.css', './app.js', './core.js', './seeds.js', './pwa.js', './manifest.webmanifest', './assets/icon.svg', './assets/icon-192.png', './assets/icon-512.png'];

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
