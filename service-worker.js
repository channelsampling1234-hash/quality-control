const CACHE_NAME = 'ptgam-oms-shell-v48';
const APP_SHELL = [
  './Index.html',
  './style.css?v=48',
  './script.js?v=48',
  './p5m-export.js?v=47',
  './pwa.js',
  './manifest.webmanifest',
  './logo_ptgam.png',
  './logo_watermark.png',
  './logo_geologi.png',
  './pwa-icon-192.png',
  './pwa-icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('ptgam-oms-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    const appCdnHosts = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com'];
    if (!appCdnHosts.includes(url.hostname)) return;
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        if (response && (response.ok || response.type === 'opaque')) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') return caches.match('./Index.html');
        return Response.error();
      })
  );
});
