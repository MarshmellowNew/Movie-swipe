import { start } from './app.js';
import { loadCatalog } from './api/catalog.js';

loadCatalog().then(start);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
