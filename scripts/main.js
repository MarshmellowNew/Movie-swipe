import { start } from './app.js';
import { loadCatalog } from './api/catalog.js';
import { lazyPosters } from './ui/lazy.js';

lazyPosters();

// Каталог подтягивается в фоне; ждём его не дольше полутора секунд, иначе приложение стартует без него.
Promise.race([loadCatalog(), new Promise(done => setTimeout(done, 1500))]).then(start);
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Если приложение уже управлялось старой версией, после установки новой один раз перезагружаемся: так обновление видно сразу, а не со второго запуска.
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !sessionStorage.getItem('ms:reloaded')) { sessionStorage.setItem('ms:reloaded', '1'); location.reload(); } });
}
