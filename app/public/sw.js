// Cache-first app shell. The build fills in the revision and the file list.
const CACHE = 'axialcad-__REV__';
const FILES = '__FILES__';

self.addEventListener('install', event => {
  if (!Array.isArray(FILES)) return;
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(['./', ...FILES].map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('axialcad-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The page asks for the new version only when the user chooses to reload.
self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    return hit || fetch(req);
  }));
});
