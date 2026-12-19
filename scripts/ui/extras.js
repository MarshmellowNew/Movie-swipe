// Дополнительные функции: новинки, сезоны, оценка, «на сегодня», поиск, вдвоём, копия, ссылка на список.
import { GENRES } from '../api/genres.js';
import { BASE } from '../api/catalog.js';
import * as tmdb from '../api/tmdb-client.js';
import { duoActions } from './duo.js';
import { topGenres, genreAffinity, topPeople, rank, shuffle } from '../recommendation/engine.js';
import { profile, save, mark, listBy, getToken, isHidden, cleanItem, restore, freshStore } from '../storage/local-storage.js';
import { backHTML, posterStyle, genreNames, esc, icon, brand, thumb, info, merge, lite, adaptShade, people } from './card-renderer.js';
import { app, screen, toast } from './screen-manager.js';

let ctx;
const today = () => new Date().toISOString().slice(0, 10);
const header = title => `<header><h2>${title}</h2><button class="round small glass" data-x="back" aria-label="Назад">${icon('back')}</button></header>`;
const known = uid => BASE.find(x => x.uid === uid);

/* ---------- всплывающая панель ---------- */
function sheet(html, onClick) {
  document.querySelector('.sheet')?.remove();
  const el = document.createElement('div');
  el.className = 'sheet';
  el.innerHTML = `<div class="glass" role="dialog" aria-modal="true">${html}</div>`;
  el.addEventListener('click', e => {
    if (e.target === el || e.target.closest('[data-unflip]')) return el.remove();
    const b = e.target.closest('button');
    if (b && onClick) onClick(b, el);
  });
  document.body.append(el);
  return el;
}

async function details(film) {
  film = { id: Number(film.uid.split(':')[1]) || undefined, ...film };
  const demo = film.uid.startsWith('demo:'), base = demo || film.full ? film : known(film.uid);
  const el = sheet(backHTML(film, base && (demo || !getToken()) ? base : base ? lite(base) : null, base || getToken() ? '' : 'Подробности недоступны без каталога.'));
  if (demo || !getToken()) return;
  // с ключом TMDB догружаем фото людей, трейлер и где посмотреть
  try { el.firstElementChild.innerHTML = backHTML(film, merge(base, await tmdb.loadDetails(film))); }
  catch { el.firstElementChild.innerHTML = base ? backHTML(film, base) : backHTML(film, null, 'Не удалось загрузить подробности.'); }
}

/** Фильм по uid: из текущего поиска, из каталога и из ваших отметок. */
const lookup = uid => found.find(x => x.uid === uid) || [...Object.values(fresh).filter(Array.isArray).flat(), ...(feed?.items || []), ...personItems].find(x => x.uid === uid) || { ...known(uid), ...profile.items[uid] };

/* ---------- 2. новинки по вкусу ---------- */
let news = [];
export async function showNews() {
  const taste = genreAffinity(), liked = topGenres();
  if (!liked.length) return;
  const since = profile.newsSince || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const fresh = x => x.date?.length === 10 && x.date > since && x.date <= today() && !isHidden(x.uid)
    && (profile.filters.type === 'all' || x.type === profile.filters.type) && x.genres.reduce((s, g) => s + (taste[g] || 0), 0) > 0;
  news = BASE.filter(fresh);
  if (!news.length && getToken()) {
    const year = new Date().getFullYear();
    const type = profile.filters.type === 'tv' ? 'tv' : 'movie';
    try { news = (await tmdb.discover(type, { from: year - 1, to: year, min: 6, votes: 30 }, 'date', liked, 1)).items.filter(fresh); }
    catch { return; }
  }
  news = rank(news).slice(0, 10).map(x => ({ ...x, why: 'Новинка по вашему вкусу' }));
  const stage = document.getElementById('stage');
  if (!news.length || !stage || !ctx.onDeck() || document.querySelector('.news')) return;
  stage.insertAdjacentHTML('beforebegin', `<button class="btn glass news" data-x="news">Новинок по вашему вкусу: ${news.length}</button>`);
}

/* ---------- 3. новые сезоны ---------- */
export async function checkSeasons(redraw) {
  let changed = false;
  for (const item of listBy('want').filter(i => i.type === 'tv').slice(0, 20)) {
    let seasons = known(item.uid)?.seasons || 0;
    if (!seasons && getToken() && !item.uid.startsWith('demo:')) {
      try { seasons = await tmdb.loadSeasons(item); } catch { continue; }
    }
    const current = profile.items[item.uid];
    if (!seasons || !current) continue;
    if (current.seasons && seasons > current.seasons) { current.newSeason = true; changed = true; }
    current.seasons = seasons;
  }
  save();
  if (changed) redraw();
}

/* ---------- 4. оценка после просмотра ---------- */
export function askVerdict(uid) {
  const item = profile.items[uid];
  if (!item) return;
  sheet(`<h2>Понравилось?</h2><p>${esc(item.title)}</p>
    <div class="row" style="margin-top:16px"><button class="btn glass" data-v="bad">Нет</button><button class="btn primary" data-v="fav">Да</button></div>
    <p style="margin-top:10px"><button class="btn" style="width:100%" data-v="">Пока не знаю</button></p>`, (b, el) => {
    item.fav = b.dataset.v === 'fav'; item.bad = b.dataset.v === 'bad'; save();
    el.remove(); ctx.redraw();
  });
}

/* ---------- 7. что на сегодня ---------- */
const TIMES = { short: 'До 100 минут', medium: 'До 2 часов', any: 'Любое', tv: 'Сериал' };
const MOODS = {
  any: ['Любое', []], light: ['Лёгкое', ['comedy', 'family', 'animation', 'romance']], tense: ['Напряжённое', ['thriller', 'crime', 'mystery', 'horror']],
  big: ['Зрелищное', ['action', 'adventure', 'scifi', 'fantasy']], deep: ['Вдумчивое', ['drama', 'history', 'documentary']],
};
const evening = { time: 'any', mood: 'any' };
let ideas = [];

const minutes = length => { const m = /(\d+) ч (\d+)/.exec(length || ''); return m ? m[1] * 60 + Number(m[2]) : 0; };

function tonight() {
  ctx.setSwipe(null);
  const chips = (key, list) => list.map(([v, t]) => `<button data-x="${key}" data-v="${v}" aria-pressed="${evening[key] === v}">${t}</button>`).join('');
  screen(`${header('Что на сегодня')}<div class="scroll">
    <h3>Время</h3><div class="chips">${chips('time', Object.entries(TIMES))}</div>
    <h3>Настроение</h3><div class="chips">${chips('mood', Object.entries(MOODS).map(([k, v]) => [k, v[0]]))}</div>
    <p style="margin:18px 0"><button class="btn primary" style="width:100%" data-x="suggest">Предложить три варианта</button></p>
    <div id="ideas"></div></div>`, 'deck');
}

async function suggest() {
  const box = document.getElementById('ideas');
  box.innerHTML = '<p class="muted">Подбираю…</p>';
  const moods = MOODS[evening.mood][1];
  const fits = x => (evening.time === 'tv' ? x.type === 'tv' : x.type === 'movie' || evening.time === 'any') && (!moods.length || x.genres.some(g => moods.includes(g)));
  const saved = shuffle(listBy('want').map(i => ({ ...i, ...known(i.uid), saved: true })).filter(fits));
  let others = BASE.filter(x => !profile.items[x.uid] && x.rating >= 7 && fits(x));
  if (getToken() && others.length < 20) {
    const type = evening.time === 'tv' ? 'tv' : 'movie';
    try { others = (await tmdb.discover(type, { from: 1970, to: new Date().getFullYear(), min: 7, votes: 300 }, 'random', moods.length ? moods : topGenres(), 1 + Math.floor(Math.random() * 5))).items.filter(x => !profile.items[x.uid] && fits(x)); }
    catch { /* остаёмся на том, что есть */ }
  }
  const limit = { short: 100, medium: 120 }[evening.time];
  ideas = [];
  // не больше двух из отложенного, чтобы было и что-то новое
  for (const film of [...saved, ...rank(others, { sort: 'random' }).slice(0, 30)]) {
    if (ideas.length === 3) break;
    if (ideas.some(i => i.uid === film.uid) || (film.saved && ideas.filter(i => i.saved).length === 2)) continue;
    let length = film.length;
    if (limit && !length && getToken() && !film.uid.startsWith('demo:')) {
      try { length = (await tmdb.loadDetails(film)).length; } catch { continue; }
    }
    if (limit && !(minutes(length) && minutes(length) <= limit)) continue;
    ideas.push({ ...film, length });
  }
  if (!document.getElementById('ideas')) return;
  box.innerHTML = ideas.map((f, i) => `<div class="item glass">${thumb(f)}${info(f, [f.saved && 'из вашего списка', f.length, genreNames(f)].filter(Boolean).join(' · '))}
    <button data-x="idea" data-v="${i}" aria-label="Подробнее">${icon('play')}</button></div>`).join('')
    || '<p class="muted">Ничего не нашлось. Попробуйте другое время или настроение.</p>';
}

/* ---------- 9. поиск ---------- */
let found = [], searchTimer, searchRun = 0, lastQuery = '';
const RECENT = 8;
/** Запоминает поиск. «мат» и «матр» не копятся: недописанный запрос заменяется полным. */
function remember(q) {
  const text = q.trim();
  if (text.length < 2) return;
  const key = s => s.toLowerCase().replaceAll('ё', 'е');
  profile.recent = [text, ...(profile.recent || []).filter(r => !key(text).startsWith(key(r)) && key(r) !== key(text))].slice(0, RECENT);
  save();
}
function recentHTML() {
  const list = profile.recent || [];
  return list.length ? `<div class="sec"><h3>Недавние</h3><button data-x="clearRecent">Очистить</button></div>
    <div class="chips">${list.map((r, i) => `<button data-x="recent" data-v="${i}">${icon('clock')}${esc(r)}</button>`).join('')}</div>` : '';
}
function searchScreen() {
  ctx.setSwipe(null);
  lastQuery = '';
  screen(`${header('Поиск')}<input type="search" id="query" placeholder="Название фильма или сериала" autocomplete="off"><div class="scroll" id="found">${recentHTML()}</div>`, 'deck');
  document.getElementById('query').focus();
}

async function runSearch(text) {
  const q = text.trim().toLowerCase().replaceAll('ё', 'е'), run = ++searchRun;
  let results = q.length < 2 ? [] : BASE.filter(x => x.title.toLowerCase().replaceAll('ё', 'е').includes(q));
  if (q.length >= 2 && getToken()) {
    try { const remote = await tmdb.search(q); results = [...results, ...remote.filter(r => !results.some(x => x.uid === r.uid))]; }
    catch { /* остаются результаты из каталога */ }
  }
  if (run !== searchRun) return;
  found = results.slice(0, 30);
  lastQuery = q;
  if (found.length) remember(text);
  renderFound(q);
}

function renderFound(q = lastQuery) {
  const box = document.getElementById('found');
  if (!box) return;
  if (!q || q.length < 2) { box.innerHTML = recentHTML(); return; }
  box.innerHTML = found.map((f, i) => {
    const item = profile.items[f.uid];
    return `<div class="item glass" data-open="${f.uid}">${thumb(f)}${info(f, item?.fav ? 'Любимое' : item?.action === 'want' ? 'В списке' : genreNames(f))}
      <button data-x="love" data-v="${i}" aria-pressed="${!!item?.fav}" aria-label="Смотрел, понравилось">${icon('heart')}</button>
      <button data-x="keep" data-v="${i}" aria-pressed="${item?.action === 'want'}" aria-label="Буду смотреть">${icon('bookmark')}</button></div>`;
  }).join('') || (q?.length >= 2 ? '<p class="muted">Ничего не найдено.</p>' : '');
}

/* ---------- вкладка «Новинки» ---------- */
const KINDS = {
  movie: { type: 'movie', future: false, title: 'Фильмы', all: 'Новые фильмы' },
  tv: { type: 'tv', future: false, title: 'Сериалы', all: 'Новые сериалы' },
  soonMovie: { type: 'movie', future: true, title: 'Скоро: фильмы', all: 'Скоро в кино' },
  soonTv: { type: 'tv', future: true, title: 'Скоро: сериалы', all: 'Скоро: сериалы' },
};
let fresh = { movie: [], tv: [], soonMovie: [], soonTv: [], at: 0 };
let feed = null, personItems = [];
const STALE = 3 * 36e5;
const shortDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '') : '';
const byDate = (a, b) => (b.date || '').localeCompare(a.date || '');
/** Просмотренное и отклонённое в новинках не показываем, добавленное в «К просмотру» помечаем галочкой. */
const hidden = f => ['watched', 'skip'].includes(profile.items[f.uid]?.action);

/** Без ключа TMDB берём свежее из каталога приложения; если там совсем пусто, показываем самое новое из того, что есть. */
function fromCatalog(type) {
  const list = BASE.filter(x => x.type === type && x.date && x.date <= today()).sort(byDate);
  const cutoff = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const recent = list.filter(x => x.date >= cutoff);
  return recent.length >= 4 ? recent : list;
}

async function refreshFresh() {
  if (!getToken()) { fresh = { movie: fromCatalog('movie'), tv: fromCatalog('tv'), soonMovie: [], soonTv: [], at: Date.now() }; return; }
  const jobs = { movie: tmdb.loadFresh('movie'), tv: tmdb.loadFresh('tv'), soonMovie: tmdb.loadSoon('movie'), soonTv: tmdb.loadSoon('tv') };
  const next = { ...fresh, at: Date.now() };
  // что не загрузилось, остаётся прежним
  await Promise.all(Object.entries(jobs).map(async ([k, p]) => { try { next[k] = await p; } catch { /* оставляем старое */ } }));
  fresh = next;
  freshStore.set(fresh);
}

/** Метка «есть новое» на вкладке: появилось то, чего вы ещё не видели. */
function checkNew(visiting) {
  const ids = [...fresh.movie, ...fresh.tv].map(f => f.uid);
  if (!profile.freshSeen) profile.freshSeen = ids;
  else if (visiting) { profile.freshSeen = ids.slice(0, 300); profile.freshNew = false; }
  else if (ids.some(id => !profile.freshSeen.includes(id))) profile.freshNew = true;
  save();
  document.querySelector('#tabs [data-tab=fresh]')?.classList.toggle('has-new', !!profile.freshNew);
}
async function backgroundFresh() {
  if (!profile.done || !getToken() || document.visibilityState === 'hidden') return;
  if (!fresh.at) fresh = freshStore.get() || fresh;
  if (Date.now() - fresh.at < STALE) return;
  await refreshFresh();
  checkNew(!!document.getElementById('fresh'));
}

const ncard = (f, cls = '') => {
  const st = profile.items[f.uid]?.action;
  return `<article class="ncard ${cls}" data-open="${f.uid}" style="${posterStyle(f, 'w342')}" tabindex="0" aria-label="${esc(f.title)}">
  ${f.date ? `<span class="when glass">${shortDate(f.date)}</span>` : ''}${st === 'want' ? `<span class="mark glass">${icon('check')}</span>` : ''}
  <div class="cap glass"><b>${esc(f.title)}</b><span>${f.rating ? '★ ' + f.rating.toFixed(1) : ''}${f.rating && f.year ? ' · ' : ''}${f.year || ''}</span></div></article>`;
};

function rail(kind, loading) {
  const { title } = KINDS[kind], list = fresh[kind].filter(f => !hidden(f)).slice(0, 10);
  if (!list.length) {
    const why = loading ? 'Загружаю…' : kind.startsWith('soon') && !getToken() ? 'Чтобы видеть будущие релизы, подключите ключ TMDB в настройках.' : 'Пока ничего нового.';
    return `<div class="sec"><h3>${title}</h3></div><p class="muted">${why}</p>`;
  }
  return `<div class="sec"><h3>${title}</h3><button data-x="freshAll" data-v="${kind}">Все ${icon('right')}</button></div>
    <div class="rail">${list.map(f => ncard(f)).join('')}<button class="ncard more glass" data-x="freshAll" data-v="${kind}">${icon('right')}<span>Все</span></button></div>`;
}

function shade(root) {
  root.querySelectorAll('.ncard[data-open]').forEach(el => { if (!el.style.getPropertyValue('--shade')) adaptShade(el, lookup(el.dataset.open)); });
}

function drawFresh(loading) {
  const stamp = fresh.at ? `Обновлено ${new Date(fresh.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '';
  screen(`<header><h2>Новинки</h2><span class="muted small-text">${stamp}</span></header>
    <div class="scroll wide" id="fresh">${Object.keys(KINDS).map(k => rail(k, loading)).join('')}</div>`, 'fresh');
  shade(document);
}

export async function showFresh() {
  ctx.setSwipe(null);
  if (!fresh.at) fresh = freshStore.get() || fresh;
  fresh = { movie: [], tv: [], soonMovie: [], soonTv: [], ...fresh };
  if (!getToken()) { await refreshFresh(); checkNew(true); return drawFresh(false); }
  const stale = Date.now() - fresh.at > STALE;
  drawFresh(stale && !fresh.at);
  checkNew(true);
  if (stale) { await refreshFresh(); if (document.getElementById('fresh')) { drawFresh(false); checkNew(true); } }
}

/* ----- «Все»: бесконечная лента карточек ----- */
function showEnd(text) { const el = document.getElementById('feedEnd'); if (el) el.textContent = text; }

function appendCards(items) {
  const grid = document.getElementById('feedGrid');
  if (!grid) return;
  grid.insertAdjacentHTML('beforeend', items.map(f => ncard(f, 'g')).join(''));
  shade(grid);
}

async function loadMore() {
  const f = feed;
  if (!f || f.loading || f.done) return;
  f.loading = true;
  showEnd('Загружаю…');
  try {
    const k = KINDS[f.kind];
    let added = 0;
    // пока не наберём хотя бы несколько новых карточек (часть может быть скрыта как просмотренная)
    while (added < 8 && f.cursor) {
      const r = await tmdb.feedPage(k.type, k.future, f.cursor);
      f.cursor = r.cursor;
      const fresher = r.items.filter(x => !f.seen.has(x.uid)).map(x => (f.seen.add(x.uid), x)).filter(x => !hidden(x));
      f.items.push(...fresher);
      if (feed === f) appendCards(fresher);
      added += fresher.length;
    }
    if (!f.cursor) f.done = true;
    if (feed === f) showEnd(f.done ? 'Это всё на сегодня.' : '');
  } catch {
    if (feed === f) showEnd('Не удалось загрузить. Прокрутите ещё раз.');
  }
  f.loading = false;
  // если конец ленты всё ещё на экране (мало карточек), берём следующую порцию
  const end = document.getElementById('feedEnd');
  if (feed === f && !f.done && end && end.getBoundingClientRect().top < innerHeight + 300) loadMore();
}

function freshAll(kind) {
  ctx.setSwipe(null);
  const f = { kind, cursor: getToken() ? { w: 0, page: 1 } : null, loading: false, done: !getToken(), seen: new Set(), items: [] };
  feed = f;
  const first = fresh[kind].filter(x => !hidden(x));
  first.forEach(x => f.seen.add(x.uid));
  f.items.push(...first);
  screen(`${header(KINDS[kind].all)}<div class="scroll" id="freshAll"><div class="grid2" id="feedGrid">${first.map(x => ncard(x, 'g')).join('')}</div>
    <div id="feedEnd" class="feed-end muted small-text"></div></div>`, 'fresh');
  shade(document);
  if (f.done) showEnd(first.length ? 'Это всё. Подключите ключ TMDB, чтобы лента не кончалась.' : 'Пока пусто.');
  else {
    const root = document.getElementById('freshAll');
    new IntersectionObserver(es => { if (es[0].isIntersecting) loadMore(); }, { root, rootMargin: '500px' }).observe(document.getElementById('feedEnd'));
    loadMore();
  }
}

/* ----- человек: его фильмы ----- */
async function personScreen(id, name) {
  ctx.setSwipe(null);
  document.querySelector('.sheet')?.remove();
  screen(`${header(esc(name))}<div class="scroll"><div class="grid2" id="personGrid"></div><p class="muted small-text feed-end" id="personNote">Загружаю…</p></div>`, 'deck');
  try {
    personItems = await tmdb.loadPersonFilms(id);
    const grid = document.getElementById('personGrid');
    if (!grid) return;
    grid.innerHTML = personItems.map(f => ncard(f, 'g')).join('');
    document.getElementById('personNote').textContent = personItems.length ? '' : 'Фильмов не нашлось.';
    shade(grid);
  } catch { const n = document.getElementById('personNote'); if (n) n.textContent = 'Не удалось загрузить фильмы.'; }
}

/* ----- «Ваш вкус» ----- */
function tasteScreen() {
  ctx.setSwipe(null);
  const aff = Object.entries(genreAffinity());
  const liked = aff.filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const disliked = aff.filter(([, v]) => v < -0.05).sort((a, b) => a[1] - b[1]).slice(0, 3);
  const bar = ([g, v]) => `<div class="tbar ${v < 0 ? 'neg' : ''}"><span>${GENRES[g]}</span><i><u style="width:${Math.round(Math.min(1, Math.abs(v) / 2) * 100)}%"></u></i></div>`;
  const watched = listBy('watched');
  const stat = (n, t) => `<div class="glass"><b>${n}</b><span>${t}</span></div>`;
  const crew = topPeople().slice(0, 8);
  screen(`${header('Ваш вкус')}<div class="scroll" id="taste">
    <div class="stats">${stat(watched.length, 'просмотрено')}${stat(listBy('want').length, 'в планах')}${stat(watched.filter(i => i.fav).length, 'любимых')}${stat(listBy('skip').length, 'отклонено')}</div>
    <h3>Любимые жанры</h3>${liked.map(bar).join('') || '<p class="muted">Пока мало данных, продолжайте свайпать.</p>'}
    ${disliked.length ? `<h3>Не ваше</h3>${disliked.map(bar).join('')}` : ''}
    <h3>Режиссёры и актёры</h3>${crew.length ? people(crew) : '<p class="muted">Появятся, когда добавите несколько фильмов в «К просмотру».</p>'}
  </div>`, 'settings');
}

/* ---------- 8. резервная копия ---------- */
function exportProfile() {
  const data = JSON.stringify({ app: 'movieswipe', calibrated: profile.calibrated, items: profile.items });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  link.download = `movieswipe-${today()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function importProfile(file) {
  if (!file) return;
  try {
    if (file.size > 3e6) throw new Error('Файл слишком большой');
    const count = restore(JSON.parse(await file.text()));
    toast(`Загружено отметок: ${count}`); ctx.go('deck');
  } catch (e) { toast(e instanceof SyntaxError ? 'Это не файл копии' : e.message); }
}

/* ---------- 11. ссылка на список ---------- */
const encode = data => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(data)))).replaceAll('+', '-').replaceAll('/', '_');
const decode = text => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))));

async function share() {
  const rows = listBy('want').slice(0, 30).map(i => [i.uid, i.type, i.title, i.year, i.rating, i.poster, i.genres]);
  const url = `${location.origin}${location.pathname}#share=${encode(rows)}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Мой список MovieSwipe', url });
    else { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); }
  } catch (e) {
    if (e.name !== 'AbortError') sheet(`<h2>Ссылка на список</h2><input type="text" readonly value="${esc(url)}" style="margin-top:14px">`);
  }
}

/** Открывает присланный список. Возвращает true, если он есть в адресе. */
export function sharedList() {
  const match = /^#share=([\w=-]+)$/.exec(location.hash);
  if (!match) return false;
  window.history.replaceState(null, '', location.pathname);
  let items;
  try { items = decode(match[1]).slice(0, 30).map(([uid, type, title, year, rating, poster, genres]) => cleanItem({ uid, type, title, year, rating, poster, genres })).filter(Boolean); }
  catch { toast('Ссылка повреждена'); return false; }
  if (!items.length) return false;
  ideas = items;
  screen(`<header>${brand}</header><h2>Вам прислали список</h2><div class="scroll" style="margin-top:14px">
    ${items.map(f => `<div class="item glass">${thumb(f)}${info(f, genreNames(f))}</div>`).join('')}
    <p style="margin-top:16px;display:grid;gap:10px"><button class="btn primary" data-x="accept">Добавить в мой список</button><button class="btn glass" data-x="home">Не добавлять</button></p></div>`);
  return true;
}

/* ---------- события ---------- */
export function initExtras(context) {
  ctx = context;
  document.addEventListener('click', e => {
    const p = e.target.closest('[data-person]');
    if (p) personScreen(Number(p.dataset.person), p.dataset.name);
  });
  document.addEventListener('visibilitychange', backgroundFresh);
  setTimeout(backgroundFresh, 1500);
  const leave = () => (profile.done ? ctx.go('deck') : location.reload());
  const actions = {
    ...duoActions({ setSwipe: ctx.setSwipe, setIdeas: list => { ideas = list; } }),
    back: () => ctx.go(document.getElementById('freshAll') ? 'fresh' : document.getElementById('taste') ? 'settings' : 'deck'), home: leave,
    freshAll, taste: tasteScreen,
    recent: v => { const q = (profile.recent || [])[v]; if (q) { document.getElementById('query').value = q; runSearch(q); } },
    clearRecent: () => { profile.recent = []; save(); renderFound(''); },
    news: () => { profile.newsSince = today(); save(); document.querySelector('.news')?.remove(); ctx.prepend(news); },
    search: searchScreen, tonight, suggest, share, export: exportProfile,
    time: v => { evening.time = v; tonight(); }, mood: v => { evening.mood = v; tonight(); },
    idea: v => details(ideas[v]),
    love: v => { const f = found[v]; mark(f, 'watched'); Object.assign(profile.items[f.uid], { fav: true, bad: false }); save(); renderFound(); toast('Учту во вкусе'); },
    keep: v => { mark(found[v], 'want'); renderFound(); toast('Добавлено в «К просмотру»'); },
    accept: () => { ideas.filter(f => profile.items[f.uid]?.action !== 'want').forEach(f => mark(f, 'want')); toast('Список добавлен'); leave(); },
  };
  app.addEventListener('click', e => {
    // нажатие на строку списка открывает подробности (кнопки внутри строки работают как раньше)
    const row = e.target.closest('[data-open]');
    if (row && !e.target.closest('button,a')) return details(lookup(row.dataset.open));
    const b = e.target.closest('button[data-x]');
    if (b) actions[b.dataset.x](b.dataset.v);
  });
  app.addEventListener('input', e => {
    if (e.target.id !== 'query') return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(e.target.value), 300);
  });
  app.addEventListener('change', e => { if (e.target.id === 'import') importProfile(e.target.files[0]); });
}
