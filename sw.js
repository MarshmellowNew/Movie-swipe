const SHELL = 'ms-shell-v39', IMAGES = 'ms-images-v1', API = 'ms-api-v1', DATA = 'ms-data-v1';
const FILES = ['./', 'index.html', 'manifest.json', 'styles/main.css', 'styles/card.css', 'styles/animations.css',
  'scripts/main.js', 'scripts/app.js',
  'scripts/api/genres.js', 'scripts/api/normalize.js', 'scripts/api/catalog.js', 'scripts/api/countries.js', 'scripts/api/tmdb-client.js', 'scripts/api/demo-data.js',
  'scripts/ui/extras.js', 'scripts/ui/back.js', 'scripts/ui/duo.js', 'scripts/ui/card-renderer.js', 'scripts/ui/screen-manager.js', 'scripts/ui/lazy.js',
  'scripts/swipe/swipe-engine.js', 'scripts/recommendation/engine.js', 'scripts/recommendation/feed.js', 'scripts/storage/local-storage.js',
  'assets/icons/icon.svg', 'assets/icons/apple-touch-icon.png'];
const API_FRESH = 30 * 6e4, API_MAX = 6 * 36e5;

self.addEventListener('install', e => e.waitUntil(
  caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('ms-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));

/** Подрезаем кэш редко: перебор всех ключей на каждую картинку тормозил загрузку. */
const trim = async (cache, max) => { if (Math.random() > 0.05) return; const keys = await cache.keys(); keys.slice(0, Math.max(0, keys.length - max)).forEach(k => cache.delete(k)); };

async function image(e) {
  const c = await caches.open(IMAGES), hit = await c.match(e.request);
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.ok || res.type === 'opaque') { c.put(e.request, res.clone()); trim(c, 700); }
  return res;
}

/** Ответы TMDB переживают перезапуск: свежие отдаём сразу, чуть старые отдаём и обновляем в фоне. */
async function api(e) {
  const c = await caches.open(API), hit = await c.match(e.request);
  const age = hit ? Date.now() - Number(hit.headers.get('x-cached-at') || 0) : Infinity;
  const net = () => fetch(e.request).then(async res => {
    if (res.ok) {
      const headers = new Headers(res.headers); headers.set('x-cached-at', Date.now());
      c.put(e.request, new Response(await res.clone().blob(), { status: 200, headers })); trim(c, 300);
    }
    return res;
  });
  if (hit && age < API_MAX) { if (age > API_FRESH) e.waitUntil(net().catch(() => {})); return hit; }
  try { return await net(); } catch (err) { if (hit) return hit; throw err; }
}

/** Каталог и оболочка: сначала кэш (мгновенно), каталог обновляется в фоне. */
async function same(e, url) {
  if (url.pathname.endsWith('/data/catalog.json')) {
    const c = await caches.open(DATA), hit = await c.match(e.request);
    const net = fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }
  const hit = await caches.match(e.request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.ok) caches.open(SHELL).then(c => c.put(e.request, res.clone()));
  return res;
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.hostname === 'image.tmdb.org') e.respondWith(image(e));
  else if (url.hostname === 'api.themoviedb.org') e.respondWith(api(e));
  else if (url.origin === location.origin) e.respondWith(same(e, url));
});

self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(w => w[0] ? w[0].focus() : clients.openWindow('./'))); });
/** Фоновая проверка (Android, Chrome, установленное приложение): если дата выхода из листа ожидания наступила, пишем об этом. */
self.addEventListener('periodicsync', e => {
  if (e.tag !== 'ms-release') return;
  e.waitUntil((async () => {
    if (Notification.permission !== 'granted') return;
    const c = await caches.open('ms-wait'), hit = await c.match('wait.json');
    if (!hit) return;
    const today = new Date().toISOString().slice(0, 10), list = await hit.json();
    const out = list.filter(i => i.date <= today);
    if (!out.length) return;
    await c.put('wait.json', new Response(JSON.stringify(list.filter(i => i.date > today))));
    await self.registration.showNotification('MovieSwipe: вышло', { body: out.map(i => i.title).slice(0, 3).join(', '), icon: 'assets/icons/icon.svg', tag: 'ms-release' });
  })());
});
