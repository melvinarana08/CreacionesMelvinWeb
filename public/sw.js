// sw.js — service worker offline-first (app shell en caché).
// API: nunca se cachea (la cola local de IndexedDB cubre el offline).
const CACHE = 'cm-sales-v31';
const PRECACHE = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js?v=31',
  '/ui-interactions.js',
  '/receipt-image.js',
  '/domain.js?v=31',
  '/corbata.js',
  '/storage.js',
  '/api.js',
  '/printer.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  const requests = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(requests)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return; // POST etc. nunca se cachean
  if (url.pathname.startsWith('/api/')) return; // API: red directa

  if (event.request.mode === 'navigate') {
    // Network-first para el HTML: siempre intentar versión fresca sin envenenar caché con 5xx/4xx
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request).then((r) => r || caches.match('/')))
    );
    return;
  }

  // Cache-first para assets estáticos con respaldo de red
  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy));
          }
          return res;
        })
    )
  );
});
