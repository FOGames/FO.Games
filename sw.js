const CACHE_NAME = 'fogames-v4';
const PRECACHE = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './games.json',
  './new.json',
  './manifest.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(name => name !== CACHE_NAME).map(name => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

function isSameOrigin(request) {
  return new URL(request.url).origin === self.location.origin;
}

function updateCache(request, response) {
  if (!response || !response.ok || !isSameOrigin(request)) return response;
  const copy = response.clone();
  caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
  return response;
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !isSameOrigin(event.request)) return;

  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then(response => updateCache(event.request, response))
      .catch(() => caches.match(event.request).then(cached => cached || Response.error()))
  );
});
