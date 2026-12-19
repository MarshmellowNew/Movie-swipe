const SHELL = 'ms-shell-v20', IMAGES = 'ms-images-v1';
const FILES = ['./', 'index.html', 'manifest.json', 'styles/main.css', 'styles/card.css', 'styles/animations.css',
  'scripts/main.js', 'scripts/app.js', 'scripts/api/genres.js', 'scripts/api/normalize.js', 'scripts/api/catalog.js', 'scripts/ui/extras.js', 'scripts/ui/back.js', 'scripts/ui/duo.js', 'scripts/api/countries.js', 'scripts/api/tmdb-client.js', 'scripts/api/demo-data.js',
  'scripts/swipe/swipe-engine.js', 'scripts/recommendation/engine.js', 'scripts/recommendation/feed.js', 'scripts/storage/local-storage.js',
  'scripts/ui/card-renderer.js', 'scripts/ui/screen-manager.js', 'assets/icons/icon.svg'];

self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'image.tmdb.org') {
    e.respondWith(caches.open(IMAGES).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      c.put(e.request, res.clone());
      const keys = await c.keys();
      if (keys.length > 400) c.delete(keys[0]);
      return res;
    }));
  } else if (url.origin === location.origin) {
    e.respondWith(fetch(e.request).then(res => {
      const copy = res.clone();
      if (res.ok) caches.open(SHELL).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request)));
  }
});
