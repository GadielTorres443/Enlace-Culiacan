const CACHE_NAME = 'enlace-culiacan-v9';
const TILE_CACHE = 'enlace-culiacan-tiles-v3';
const FONT_CACHE = 'enlace-culiacan-fonts-v1';
const MAX_CACHED_TILES = 450;
let tilePutCounter = 0;
const CORE_ASSETS = ['/', '/index.html', '/pasajero', '/chofer', '/manifest.webmanifest', '/icon.svg'];

// Código, estilos y trazos de las rutas: así la app abre aunque no haya señal
async function precache() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(CORE_ASSETS);
  try {
    const res = await fetch('/precache.json', { cache: 'no-store' });
    const assets = await res.json();
    await Promise.all(assets.map((url) => cache.add(url).catch(() => {})));
  } catch {}
}

const TILE_HOSTS = new Set([
  'server.arcgisonline.com',
  'tile.openstreetmap.org',
]);

function offlineFallbackResponse() {
  return new Response('Sin conexión a red', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const excess = keys.length - maxItems;
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch {}
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precache().then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, TILE_CACHE, FONT_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Al tocar un aviso se vuelve a la app
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('/pasajero')))
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Never cache live API / SSE endpoints
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;

  // 1. Cache-first for Culiacán map tiles matched by URL string (compatible with background pre-download)
  if (TILE_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request.url, { ignoreVary: true });
        if (cached && !(request.mode === 'cors' && cached.type === 'opaque')) {
          return cached;
        }
        try {
          const res = await fetch(request);
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            // Do not overwrite a valid non-opaque CORS/default entry with an opaque one
            if (!(cached && cached.type !== 'opaque' && res.type === 'opaque')) {
              await cache.put(request.url, copy).catch(() => {});
              tilePutCounter += 1;
              if (tilePutCounter % 25 === 0) {
                trimCache(TILE_CACHE, MAX_CACHED_TILES);
              }
            }
          }
          return res;
        } catch {
          return cached || offlineFallbackResponse();
        }
      })
    );
    return;
  }

  // 2. Cache-first for Google Fonts stylesheets & WOFF2 font files
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((res) => {
              if (res && (res.status === 200 || res.type === 'opaque')) {
                cache.put(request, res.clone());
              }
              return res;
            })
            .catch(() => offlineFallbackResponse());
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // 3. Network-first for HTML navigations so new deployments NEVER serve stale index.html
  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(async () => {
          const hit =
            (await caches.match(request, { ignoreSearch: true })) ||
            (await caches.match('/')) ||
            (await caches.match('/index.html'));
          return hit || offlineFallbackResponse();
        })
    );
    return;
  }

  // 4. Cache-first for immutable hashed /assets/* and static icons/manifest
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => offlineFallbackResponse());
    })
  );
});
