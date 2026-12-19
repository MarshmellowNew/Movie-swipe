// Собирает data/catalog.json. Запуск: TMDB_KEY=... node tools/build-catalog.js
import { mkdir, writeFile } from 'node:fs/promises';
import { normalize, detailsOf } from '../scripts/api/normalize.js';

const key = process.env.TMDB_KEY;
if (!key) { console.log('TMDB_KEY не задан: сайт выйдет с демо-каталогом'); process.exit(0); }

async function get(path, params = {}, tries = 4) {
  const url = new URL('https://api.themoviedb.org/3' + path);
  Object.entries({ language: 'ru-RU', ...params }).forEach(([k, v]) => url.searchParams.set(k, v));
  const headers = key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {};
  if (!key.startsWith('eyJ')) url.searchParams.set('api_key', key);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (res.status === 429 && tries) { await new Promise(r => setTimeout(r, 2000)); return get(path, params, tries - 1); }
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

const day = d => d.toISOString().slice(0, 10);
const recent = { 'primary_release_date.gte': day(new Date(Date.now() - 90 * 864e5)), 'primary_release_date.lte': day(new Date()), sort_by: 'popularity.desc' };
const sources = [
  ['movie', '/movie/popular', 15], ['movie', '/movie/top_rated', 15], ['movie', '/discover/movie', 5, recent],
  ['tv', '/tv/popular', 8], ['tv', '/tv/top_rated', 8],
];

const wanted = new Map();
for (const [type, path, pages, params] of sources) {
  for (let page = 1; page <= pages; page++) {
    const data = await get(path, { ...params, page });
    for (const r of data.results) if (r.poster_path && !r.adult) wanted.set(`${type}:${r.id}`, { type, id: r.id });
  }
}

const queue = [...wanted.values()], items = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let next; (next = queue.pop());) {
    try {
      const d = await get(`/${next.type}/${next.id}`, { append_to_response: 'credits,videos,watch/providers', include_video_language: 'ru,en,null' });
      if (d.vote_count >= 20 && d.poster_path) items.push({ ...normalize(d, next.type), ...detailsOf(d, next.type) });
    } catch (e) { console.warn(e.message); }
  }
}));

if (items.length < 200) throw new Error('Слишком мало записей: ' + items.length);
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/catalog.json', import.meta.url), JSON.stringify({ updated: day(new Date()), items }));
console.log('Готово:', items.length);
