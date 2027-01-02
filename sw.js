/**
 * Smart Edu — Offline-First Service Worker
 * Uses dynamic base URL resolution so caching works both at root (/)
 * and on subpath hosts such as GitHub Pages (/repo-name/).
 */

const CACHE_VERSION = 'smart-edu-v1.0.27';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const BASE_URL = new URL('./', self.location.href);
const resolveUrl = (path) => new URL(path, BASE_URL).href;

const PRECACHE_PATHS = [
  './',
  './index.html',
  './offline.html',
  './manifest.json',
  './assets/icons/icon.svg',
  './assets/icons/favicon-32.png',
  './assets/icons/icon-96.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/images/welcome-campus.jpg',
  './assets/images/developer-mozammel.jpg',
  './assets/vendor/xlsx.core.min.js',
];

const INDEX_URL = resolveUrl('./index.html');
const ROOT_URL = resolveUrl('./');
const OFFLINE_URL = resolveUrl('./offline.html');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_PATHS.map((relPath) => cache.add(new Request(resolveUrl(relPath), { cache: 'reload' }))),
      );
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      clients.forEach((client) => client.postMessage({ type: 'SMARTEDU_CACHE_READY' }));
      await self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('smart-edu-') && key !== STATIC_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      clients.forEach((client) => client.postMessage({ type: 'SMARTEDU_CACHE_READY' }));
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function shouldBypass(request, url) {
  if (request.method !== 'GET') return true;
  if (!url.protocol.startsWith('http')) return true;
  if (
    url.pathname.includes('/api/')
    || url.pathname.includes('/license/verify')
    || url.pathname.includes('/node_modules/')
    || url.pathname.includes('/@vite/')
    || url.pathname.includes('/@fs/')
    || url.pathname.includes('/@id/')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (shouldBypass(request, url)) return;

  // 1. HTML Navigation: Network first, cache fallback, then offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            cache.put(INDEX_URL, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cachedIndex = (await caches.match(INDEX_URL)) || (await caches.match(ROOT_URL));
          if (cachedIndex) return cachedIndex;
          return (await caches.match(OFFLINE_URL)) || new Response('Offline', { status: 503 });
        }
      })(),
    );
    return;
  }

  // 2. Webfonts (SolaimanLipi, Hind Siliguri, Plus Jakarta Sans, JetBrains Mono): Cache first
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com' ||
    url.origin === 'https://fonts.maateen.me'
  ) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            const cache = await caches.open(RUNTIME_CACHE);
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', { status: 504 });
        }
      })(),
    );
    return;
  }

  // 3. Same-origin scripts & stylesheets: Network first (prevents mismatched ES module versions), cache fallback offline
  if (
    url.origin === self.location.origin
    && (url.pathname.endsWith('.js') || url.pathname.endsWith('.mjs') || url.pathname.endsWith('.css'))
  ) {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            cache.put(request, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cached = await caches.match(request);
          if (cached) return cached;
          return new Response('', { status: 504 });
        }
      })(),
    );
    return;
  }

  // 4. Other same-origin static assets (images, icons, manifest): Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        const networkPromise = fetch(request)
          .then(async (response) => {
            if (response && response.ok) {
              const cache = await caches.open(RUNTIME_CACHE);
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const networkResponse = await networkPromise;
        if (networkResponse) return networkResponse;

        if (request.destination === 'document') {
          return (await caches.match(OFFLINE_URL)) || new Response('Offline', { status: 503 });
        }
        return new Response('', { status: 504 });
      })(),
    );
  }
});
