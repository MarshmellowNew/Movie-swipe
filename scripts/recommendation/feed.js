// Бесконечная лента: следующая порция карточек. Пустой она не бывает.
import * as tmdb from '../api/tmdb-client.js';
import { BASE, isDemo } from '../api/catalog.js';
import { GENRES } from '../api/genres.js';
import { profile, save, getToken, listBy, isHidden, revisitNote } from '../storage/local-storage.js';
import { activeFilters, ladder, matches, mismatch, rank, topGenres, topPeople, reason, shuffle, diversify } from './engine.js';

const WANT = 12;
const pick = (list, n) => shuffle(list).slice(0, n);

function collector(exclude) {
  const out = [], taken = new Set(exclude), f = activeFilters();
  return {
    out,
    add(films) {
      const fresh = films.filter(x => !isHidden(x.uid) && !taken.has(x.uid) && taken.add(x.uid));
      out.push(...rank(fresh).map(x => ({ ...x, note: mismatch(x, f), why: revisitNote(x.uid) || reason(x) })));
    },
  };
}

/** Всё новое закончилось: возвращаем давно отклонённое, потом просмотренное. */
function recycle(exclude) {
  const f = activeFilters();
  const known = listBy().reverse().map(i => ({ ...i, ...BASE.find(d => d.uid === i.uid) }));
  const ofType = known.filter(x => (f.type === 'all' || x.type === f.type) && !exclude.has(x.uid));
  const order = { pass: 0, skip: 1, watched: 2, like: 3, want: 4 };
  ofType.sort((a, b) => (matches(b, f) - matches(a, f)) || (order[a.action] - order[b.action]) || (a.at - b.at));
  return ofType.slice(0, WANT).map(x => ({ ...x, note: 'Повтор: новое закончилось' }));
}

function fromBase(exclude) {
  const c = collector(exclude);
  for (const step of ladder(activeFilters())) {
    c.add(BASE.filter(x => matches(x, step)));
    if (c.out.length >= WANT) break;
  }
  return c.out.length ? c.out.slice(0, WANT) : recycle(exclude);
}

async function fromTmdb(exclude) {
  const f = activeFilters(), c = collector(exclude), steps = ladder(f);
  const types = f.type === 'all' ? ['movie', 'tv'] : [f.type];

  // личные источники: похожее на понравившееся и любимые жанры
  // сначала отталкиваемся от любимых, потом от отложенного
  const usable = listBy('want', 'like', 'watched').filter(x => !x.uid.startsWith('demo:') && types.includes(x.type));
  const liked = [...pick(usable.filter(x => x.fav), 2), ...pick(usable.filter(x => !x.fav), 2)].slice(0, 2);
  const taste = f.genres.length ? [] : topGenres();
  const favouritePeople = types.includes('movie') ? pick(topPeople().filter(p => p.id).slice(0, 6), 2) : [];
  const wait = (p, ms) => Promise.race([p, new Promise(done => setTimeout(() => done([]), ms))]);
  const personal = await wait(Promise.allSettled([
    ...favouritePeople.map(p => tmdb.loadByPerson(p)),
    ...liked.map(x => tmdb.loadSimilar(x)),
    ...(taste.length ? types.map(t => tmdb.discover(t, steps[0], f.sort, taste, 1 + Math.floor(Math.random() * 5)).then(r => r.items)) : []),
  ]), 3000);
  c.add(pick(personal.flatMap(r => r.status === 'fulfilled' ? r.value.filter(x => matches(x, steps[0])) : []), 8));
  const target = c.out.length + 6;

  // общий каталог по лестнице; курсор помнит уже пролистанные страницы
  let budget = 30;
  for (const step of steps) {
    // фильмы и сериалы грузятся одновременно, а не по очереди
    await Promise.all(types.map(async type => {
      const key = JSON.stringify([type, f.sort, step]);
      const cur = profile.cursors[key] || { page: 1, pages: 500 };
      for (let page = cur.page; page <= cur.pages && c.out.length < target && budget > 0; page++, budget--) {
        const res = await tmdb.discover(type, step, f.sort, step.genres, page);
        cur.pages = res.pages;
        if (page === cur.page && res.items.every(x => isHidden(x.uid))) cur.page++;
        c.add(res.items);
      }
      profile.cursors[key] = cur;
    }));
    if (c.out.length >= target || budget <= 0) break;
  }
  save();
  return c.out.length ? c.out.slice(0, WANT) : recycle(exclude);
}

/** Одна карточка из десяти — вне привычных жанров, чтобы лента не замыкалась. */
async function explore(batch, exclude) {
  const f = activeFilters(), taste = topGenres(4);
  const nov = profile.prefs?.novelty ?? 30, extra = Math.round(nov / 100 * 4);
  if (f.sort !== 'random' || f.genres.length || taste.length < 2 || batch.length < 6 || !extra) return;
  const taken = new Set([...exclude, ...batch.map(x => x.uid)]);
  const fits = x => matches(x, f) && !isHidden(x.uid) && !profile.items[x.uid] && !taken.has(x.uid) && !x.genres.some(g => taste.includes(g));
  let pool = BASE.filter(fits);
  if (getToken() && isDemo()) {
    const other = pick(Object.keys(GENRES).filter(g => !taste.includes(g)), 3);
    try { pool = (await tmdb.discover(f.type === 'tv' ? 'tv' : 'movie', ladder(f)[0], f.sort, other, 1)).items.filter(fits); }
    catch { pool = []; }
  }
  // одна «на пробу» в начале порции и ещё одна ближе к концу, если порция большая
  const cards = pick(pool.filter(x => x.rating >= 7), extra);
  cards.forEach((card, n) => batch.splice(Math.min(2 + n * 3, batch.length), 0, { ...card, note: '', why: 'На пробу: не ваш обычный жанр' }));
}

/** exclude: uid карточек, которые уже стоят в очереди. */
export async function nextBatch(exclude = new Set()) {
  let batch = [], error = null;
  if (getToken()) {
    try { batch = await fromTmdb(exclude); }
    catch (e) { error = e; }
  }
  if (!batch.length) batch = fromBase(exclude);
  if (profile.filters.sort === 'random') batch = diversify(batch);
  await explore(batch, exclude);
  return { batch, error };
}
