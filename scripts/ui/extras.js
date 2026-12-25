// Дополнительные функции: новинки, сезоны, оценка, «на сегодня», поиск, вдвоём, копия, ссылка на список.
import { GENRES } from '../api/genres.js';
import { BASE } from '../api/catalog.js';
import * as tmdb from '../api/tmdb-client.js';
import { duoActions } from './duo.js';
import { topGenres, genreAffinity, topPeople, rank, shuffle } from '../recommendation/engine.js';
import { profile, save, mark, listBy, getToken, isHidden, cleanItem, restore, freshStore, pref, forget } from '../storage/local-storage.js';
import { backHTML, posterStyle, genreNames, esc, icon, brand, thumb, info, merge, lite, adaptShade, people, scoreColor, opened, bellBtn } from './card-renderer.js';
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

/** Для того, что уже есть в истории: оценить и вернуть в подбор (в сетке обложек отдельных кнопок нет). */
const withActions = (html, uid) => {
  const it = profile.items[uid];
  if (!it) return html;
  return html + `<div class="row hist-actions">${it.action === 'watched' ? `<button class="btn glass" data-hv="${esc(uid)}">${icon('star')}${it.score ? 'Изменить оценку' : 'Оценить'}</button>` : ''}<button class="btn glass" data-hr="${esc(uid)}">${icon('undo')}Вернуть в подбор</button></div>`;
};
const onDetails = (b, panel) => {
  if (b.dataset.hv) { panel.remove(); askVerdict(b.dataset.hv); }
  else if (b.dataset.hr) { forget(b.dataset.hr); panel.remove(); ctx.redraw(); toast('Возвращено в подбор'); }
};

async function details(film) {
  film = { id: Number(film.uid.split(':')[1]) || undefined, ...film };
  const demo = film.uid.startsWith('demo:'), base = demo || film.full ? film : known(film.uid);
  const el = sheet(withActions(backHTML(film, base && (demo || !getToken()) ? base : base ? lite(base) : null, base || getToken() ? '' : 'Подробности недоступны без каталога.', 'mark'), film.uid), onDetails);
  if (demo || !getToken()) return;
  // с ключом TMDB догружаем фото людей, трейлер и где посмотреть
  try { el.firstElementChild.innerHTML = withActions(backHTML(film, merge(base, await tmdb.loadDetails(film)), '', 'mark'), film.uid); }
  catch { el.firstElementChild.innerHTML = withActions(base ? backHTML(film, base, '', 'mark') : backHTML(film, null, 'Не удалось загрузить подробности.', 'mark'), film.uid); }
}

/** Фильм по uid: из текущего поиска, из каталога и из ваших отметок. */
const lookup = uid => found.find(x => x.uid === uid) || opened.get(uid) || profile.waitlist?.[uid] || (profile.seenInSearch || []).find(x => x.uid === uid) || [...Object.values(fresh).filter(Array.isArray).flat(), ...(feed?.items || []), ...personItems].find(x => x.uid === uid) || { ...known(uid), ...profile.items[uid] };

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
const WORDS = ['', 'Ужасно', 'Очень плохо', 'Плохо', 'Слабо', 'Средне', 'Нормально', 'Хорошо', 'Очень хорошо', 'Отлично', 'Шедевр'];
const STEP = 74;   // ширина кружка 64 + зазор 10

/** Диапазон рейтинга TMDB для оценки: у TMDB почти нет фильмов выше 8,6, поэтому 9 и 10 растянуты вверх. */
const band = n => n >= 10 ? [8.5, 10] : n === 9 ? [8.2, 8.5] : [n - 0.5, n + 0.5];

/** Ориентиры: сначала ваши фильмы с этой оценкой, потом известные с похожим рейтингом. */
function anchors(score, uid) {
  const mine = listBy('watched').filter(i => i.score === score && i.uid !== uid).slice(0, 8);
  const [lo, hi] = band(score);
  const other = shuffle(BASE.filter(x => x.rating >= lo && x.rating < hi && x.uid !== uid && !mine.some(m => m.uid === x.uid))).slice(0, 8 - mine.length);
  return { mine, other };
}
function refsHTML(score, uid) {
  const { mine, other } = anchors(score, uid);
  const cell = f => `<div class="ref"><span class="poster-mini" style="${posterStyle(f, 'w154')}"></span><b>${esc(f.title)}</b></div>`;
  if (!mine.length && !other.length) return '<p class="muted small-text">Пока нет примеров с такой оценкой. Ваши будущие оценки появятся здесь.</p>';
  return `${mine.length ? `<h3>Вы тоже поставили ${score}</h3><div class="refs">${mine.map(cell).join('')}</div>` : ''}
    ${other.length ? `<h3>${mine.length ? 'И ещё' : 'Для ориентира'}: рейтинг около ${score}</h3><div class="refs">${other.map(cell).join('')}</div>` : ''}`;
}

export function askVerdict(uid) {
  const item = profile.items[uid];
  if (!item) return;
  let score = item.score || 5;
  const el = sheet(`<div class="rate">
      <p class="muted small-text" style="text-align:center">Ваша оценка</p>
      <h2 style="text-align:center;margin:2px 0 6px">${esc(item.title)}</h2>
      <div class="rate-big"><b id="rbig"></b><span id="rword"></span></div>
      <div class="score-rail" id="srail">${Array.from({ length: 10 }, (_, k) => `<button class="sc" data-n="${k + 1}" style="--c:${scoreColor(k + 1)}" aria-label="Оценка ${k + 1}">${k + 1}</button>`).join('')}</div>
      <div id="rrefs"></div>
      <div class="row rate-actions"><button class="btn glass" data-v="skip">Не оценивать</button><button class="btn primary" data-v="ok">Готово</button></div>
    </div>`, (b, panel) => {
    if (b.dataset.n) return rail.scrollTo({ left: (Number(b.dataset.n) - 1) * STEP, behavior: 'smooth' });
    if (b.dataset.v === 'ok') {
      item.score = score; item.bad = score <= 4; save();
      if (score >= 7) ctx.learn?.(uid);
    }
    panel.remove(); ctx.redraw();
  });
  const rail = el.querySelector('#srail'), big = el.querySelector('#rbig'), word = el.querySelector('#rword'), refs = el.querySelector('#rrefs');
  const paint = () => {
    el.firstElementChild.style.setProperty('--c', scoreColor(score));
    big.textContent = score; word.textContent = WORDS[score];
    rail.querySelectorAll('.sc').forEach(s => s.classList.toggle('on', Number(s.dataset.n) === score));
    refs.innerHTML = refsHTML(score, uid);
  };
  rail.style.paddingInline = `${Math.max(0, (rail.clientWidth - 64) / 2)}px`;
  rail.scrollLeft = (score - 1) * STEP;
  paint();
  let tick = 0;
  rail.addEventListener('scroll', () => {
    cancelAnimationFrame(tick);
    tick = requestAnimationFrame(() => {
      const n = Math.max(1, Math.min(10, Math.round(rail.scrollLeft / STEP) + 1));
      if (n !== score) { score = n; navigator.vibrate?.(6); paint(); }
    });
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
let found = [], foundPeople = [], searchTimer, searchRun = 0, lastQuery = '';
const RECENT = 8;
/** Запоминает поиск. «мат» и «матр» не копятся: недописанный запрос заменяется полным. */
function remember(q) {
  const text = q.trim();
  if (text.length < 2) return;
  const key = s => s.toLowerCase().replaceAll('ё', 'е');
  profile.recent = [text, ...(profile.recent || []).filter(r => !key(text).startsWith(key(r)) && key(r) !== key(text))].slice(0, RECENT);
  save();
}
/** Фильмы, открытые из поиска: при возвращении в поиск они лежат первыми. */
const SEEN = 5;
function rememberSeen(f) {
  const { uid, type, id, title, original, year, rating, genres, poster, countries, lang, date } = f;
  if (!uid || !title) return;
  profile.seenInSearch = [{ uid, type, id, title, original, year, rating, genres: genres || [], poster, countries, lang, date }, ...(profile.seenInSearch || []).filter(x => x.uid !== uid)].slice(0, SEEN);
  save();
}
/** Строка человека: фото, имя, чем известен. */
const personRow = pr => `<div class="pitem glass" data-person="${pr.id}" data-name="${esc(pr.name)}" data-photo="${esc(pr.photo || '')}" data-known="${esc(pr.known || '')}" role="button" tabindex="0">
  <div class="ava" style="${pr.photo ? `background-image:url('${tmdb.img(pr.photo, 'w154')}')` : ''}"></div><div><b>${esc(pr.name)}</b><span class="sub">${esc(pr.known || 'Фильмография')}</span></div></div>`;
function rememberPerson(pr) {
  if (!pr.id || !pr.name) return;
  profile.seenPeople = [pr, ...(profile.seenPeople || []).filter(x => x.id !== pr.id)].slice(0, 3);
  save();
}
function seenHTML() {
  const list = profile.seenInSearch || [], who = profile.seenPeople || [];
  return list.length || who.length ? `<div class="sec"><h3>Вы смотрели</h3><button data-x="clearSeen">Очистить</button></div>
    ${who.map(personRow).join('')}${list.map(f => `<div class="item glass" data-open="${esc(f.uid)}">${thumb(f)}${info(f, genreNames(f))}</div>`).join('')}` : '';
}
function recentHTML() {
  const list = profile.recent || [];
  return seenHTML() + (list.length ? `<div class="sec"><h3>Недавние</h3><button data-x="clearRecent">Очистить</button></div>
    <div class="chips">${list.map((r, i) => `<button data-x="recent" data-v="${i}">${icon('clock')}${esc(r)}</button>`).join('')}</div>` : '');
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
  let people = [];
  if (q.length >= 2 && getToken()) {
    const [films, who] = await Promise.allSettled([tmdb.search(q), tmdb.searchPeople(q)]);
    if (films.status === 'fulfilled') results = [...results, ...films.value.filter(r => !results.some(x => x.uid === r.uid))];
    if (who.status === 'fulfilled') people = who.value;
  }
  if (run !== searchRun) return;
  found = results.slice(0, 30);
  foundPeople = people.slice(0, 3);
  lastQuery = q;
  if (found.length || foundPeople.length) remember(text);
  renderFound(q);
}

function renderFound(q = lastQuery) {
  const box = document.getElementById('found');
  if (!box) return;
  if (!q || q.length < 2) { box.innerHTML = recentHTML(); return; }
  box.innerHTML = (foundPeople.length ? `<div class="sec"><h3>Актёры и режиссёры</h3></div>${foundPeople.map(personRow).join('')}${found.length ? '<div class="sec"><h3>Фильмы и сериалы</h3></div>' : ''}` : '') + found.map((f, i) => {
    const item = profile.items[f.uid];
    return `<div class="item glass" data-open="${f.uid}">${thumb(f)}${info(f, item?.fav ? 'Любимое' : item?.action === 'want' ? 'В списке' : genreNames(f))}
      <button data-x="love" data-v="${i}" aria-pressed="${!!item?.fav}" aria-label="Смотрел, понравилось">${icon('heart')}</button>
      <button data-x="keep" data-v="${i}" aria-pressed="${item?.action === 'want'}" aria-label="Буду смотреть">${icon('bookmark')}</button></div>`;
  }).join('') || (q?.length >= 2 && !foundPeople.length ? '<p class="muted">Ничего не найдено.</p>' : '');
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
const hidden = f => ['watched', 'skip'].concat(pref('hideWant') ? ['want'] : []).includes(profile.items[f.uid]?.action);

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
  const st = profile.items[f.uid]?.action, soon = !!f.date && f.date > today();
  return `<article class="ncard ${soon ? 'soon' : ''} ${cls}" data-open="${f.uid}" style="${posterStyle(f, 'w342')}" tabindex="0" aria-label="${esc(f.title)}">
  ${f.date ? `<span class="when glass">${shortDate(f.date)}</span>` : ''}${st === 'want' ? `<span class="mark glass">${icon('bookmark')}</span>` : ''}${soon ? bellBtn(f, 'bell glass nbell') : ''}
  <div class="cap glass"><b>${esc(f.title)}</b><span>${f.rating ? '★ ' + f.rating.toFixed(1) : ''}${f.rating && f.year ? ' · ' : ''}${f.year || ''}</span></div></article>`;
};

/** Карточка в списке «К просмотру»: обложка как в Новинках, справа вверху «Смотрел» и «Убрать» (или колокольчик в ожидании). */
export const listCard = (f, kind) => `<article class="ncard lcard" data-open="${esc(f.uid)}" style="${posterStyle(f, 'w342')}" tabindex="0" aria-label="${esc(f.title)}">
  ${kind === 'wait' ? `<span class="when glass">${f.date ? shortDate(f.date) : 'Скоро'}</span>` : ''}
  <div class="ltools">${kind === 'wait' ? bellBtn(f, 'round small glass lbtn') : `<button class="round small glass lbtn" data-seen="${esc(f.uid)}" aria-label="Просмотрено">${icon('eye')}</button><button class="round small glass lbtn" data-remove="${esc(f.uid)}" aria-label="Убрать">${icon('trash')}</button>`}</div>
  <div class="cap glass"><b>${esc(f.title)}</b><span>${f.rating ? '★ ' + f.rating.toFixed(1) : ''}${f.rating && f.year ? ' · ' : ''}${f.year || ''}</span></div></article>`;

function rail(kind, loading) {
  const { title } = KINDS[kind], list = fresh[kind].filter(f => !hidden(f)).slice(0, 10);
  if (!list.length) {
    const why = loading ? 'Загружаю…' : kind.startsWith('soon') && !getToken() ? 'Чтобы видеть будущие релизы, подключите ключ TMDB в настройках.' : 'Пока ничего нового.';
    return `<div class="sec"><h3>${title}</h3></div><p class="muted">${why}</p>`;
  }
  return `<div class="sec"><h3>${title}</h3><button data-x="freshAll" data-v="${kind}">Все ${icon('right')}</button></div>
    <div class="rail">${list.map(f => ncard(f)).join('')}<button class="ncard more glass" data-x="freshAll" data-v="${kind}">${icon('right')}<span>Все</span></button></div>`;
}

/** Яркость обложки считаем, только когда карточка подошла к экрану: иначе скачиваются сразу все постеры. */
const shadeIO = new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  shadeIO.unobserve(e.target);
  adaptShade(e.target, lookup(e.target.dataset.open));
}), { rootMargin: '300px' });
function shade(root) {
  root.querySelectorAll('.ncard[data-open]').forEach(el => { if (!el.style.getPropertyValue('--shade')) shadeIO.observe(el); });
}

let refreshing = false;
async function freshRefresh() {
  if (refreshing) return;
  refreshing = true;
  document.getElementById('freshBtn')?.classList.add('spin');
  if (getToken()) tmdb.bust(true);
  const before = fresh.at;
  try { await refreshFresh(); } finally { tmdb.bust(false); refreshing = false; }
  if (document.getElementById('fresh')) { drawFresh(false); checkNew(true); }
  toast(getToken() ? (fresh.at > before ? 'Новинки обновлены' : 'Не удалось обновить') : 'Без ключа TMDB показан каталог');
}

function drawFresh(loading) {
  const stamp = fresh.at ? `Обновлено ${new Date(fresh.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '';
  screen(`<header><h2>Новинки</h2><div class="tools"><span class="muted small-text">${stamp}</span><button class="round small glass ${refreshing ? 'spin' : ''}" id="freshBtn" data-x="freshRefresh" aria-label="Обновить">${icon('refresh')}</button></div></header>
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

/* ----- итоги года ----- */
const MONTHS = ['Я', 'Ф', 'М', 'А', 'М', 'И', 'И', 'А', 'С', 'О', 'Н', 'Д'];
const genreHue = g => Object.keys(GENRES).indexOf(g) * 47 % 360;
/** Числа «набегают» от нуля; при «уменьшении движения» показываются сразу. */
function countUp(root) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.querySelectorAll('[data-count]').forEach(el => {
    const to = Number(el.dataset.count), dec = el.dataset.dec ? 1 : 0, t0 = performance.now();
    if (calm || !to) return (el.textContent = to.toFixed(dec));
    const tick = now => {
      const k = Math.min(1, (now - t0) / 1100), e = 1 - (1 - k) ** 3;
      el.textContent = (to * e).toFixed(dec);
      if (k < 1 && el.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function recapScreen() {
  ctx.setSwipe(null);
  const year = new Date().getFullYear(), from = new Date(year, 0, 1).getTime();
  const mine = Object.values(profile.items).filter(i => (i.at || 0) >= from);
  const seen = mine.filter(i => i.action === 'watched');
  const rated = seen.filter(i => i.score);
  const avg = rated.length ? rated.reduce((s, i) => s + i.score, 0) / rated.length : 0;
  const count = {};
  for (const i of seen) for (const g of i.genres || []) count[g] = (count[g] || 0) + 1;
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 5), max = top[0]?.[1] || 1;
  const best = [...rated].sort((a, b) => b.score - a.score || b.at - a.at).slice(0, 3);
  const crew = {};
  for (const i of seen.filter(x => (x.score || 7) >= 7)) for (const p of i.people || []) crew[p.name] = (crew[p.name] || 0) + 1;
  const who = Object.entries(crew).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const months = Array(12).fill(0);
  for (const i of seen) months[new Date(i.at).getMonth()]++;
  const mMax = Math.max(1, ...months);
  const dist = Array(10).fill(0);
  for (const i of rated) dist[i.score - 1]++;
  const dMax = Math.max(1, ...dist);
  const tv = seen.filter(i => i.type === 'tv').length;
  const stat = (n, t, c, dec) => `<div class="rs" style="--h:${c}"><b data-count="${n}" ${dec ? 'data-dec="1"' : ''}>0</b><span>${t}</span></div>`;
  const medal = ['🥇', '🥈', '🥉'];
  const empty = !seen.length;
  screen(`${header('Итоги года')}<div class="scroll recap" id="taste">
    <div class="rhero"><i></i><i></i><i></i><small>Ваш год в кино</small><h1>${year}</h1>
      <div class="big"><b data-count="${seen.length}">0</b><span>${empty ? 'пока ничего не отмечено' : 'просмотрено'}</span></div></div>
    <div class="rstats">${stat(tv, 'сериалов', 275)}${stat(seen.length - tv, 'фильмов', 200)}${stat(avg, 'средняя оценка', 130, 1)}${stat(mine.filter(i => i.action === 'want').length, 'в планах', 25)}</div>
    ${empty ? '<p class="muted" style="margin-top:18px">Отмечайте «Уже смотрел» и ставьте оценки: здесь соберутся жанры, лучшее и ваш рейтинг по месяцам.</p>' : ''}
    ${top.length ? `<h3>Любимые жанры</h3><div class="rgen">${top.map(([g, n], k) => `<div class="tbar"><span>${GENRES[g]}</span><i><u style="--w:${Math.round(n / max * 100)}%;--h:${genreHue(g)};animation-delay:${k * 90}ms"></u></i><em>${n}</em></div>`).join('')}</div>` : ''}
    ${best.length ? `<h3>Лучшее по вашим оценкам</h3><div class="podium">${best.map((i, k) => `<div class="pod p${k + 1}" data-open="${i.uid}" style="animation-delay:${k * 120}ms"><div class="pp" style="${posterStyle(i, 'w342')}"></div><span class="medal">${medal[k]}</span><span class="score-chip" style="--c:${scoreColor(i.score)}">${i.score}</span><b>${esc(i.title)}</b></div>`).join('')}</div>` : ''}
    ${rated.length ? `<h3>Ваши оценки</h3><div class="hist">${dist.map((n, k) => `<div><u style="--v:${n / dMax};--c:${scoreColor(k + 1)};animation-delay:${k * 50}ms"></u><span>${k + 1}</span></div>`).join('')}</div>` : ''}
    ${seen.length ? `<h3>По месяцам</h3><div class="hist months">${months.map((n, k) => `<div><u style="--v:${n / mMax};--c:hsl(${200 + k * 12} 80% 60%);animation-delay:${k * 40}ms"></u><span>${MONTHS[k]}</span></div>`).join('')}</div>` : ''}
    ${who.length ? `<h3>Ваши люди года</h3><div class="chips">${who.map(([n, c]) => `<button disabled>${esc(n)} · ${c}</button>`).join('')}</div>` : ''}
  </div>`, 'settings');
  countUp(app);
}

/* ----- картинка для друзей ----- */
async function shareCard(uid) {
  const f = opened.get(uid) || lookup(uid), item = profile.items[uid];
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  try {
    if (!f.poster) throw 0;
    const im = await new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = tmdb.img(f.poster, 'w780'); });
    const k = Math.max(W / im.naturalWidth, H / im.naturalHeight);
    x.drawImage(im, (W - im.naturalWidth * k) / 2, 0, im.naturalWidth * k, im.naturalHeight * k);
  } catch { const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2b3a44'); g.addColorStop(1, '#08080a'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  const shade = x.createLinearGradient(0, H * 0.5, 0, H); shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,.92)');
  x.fillStyle = shade; x.fillRect(0, H * 0.5, W, H * 0.5);
  x.fillStyle = '#fff'; x.textBaseline = 'alphabetic';
  x.font = '700 84px system-ui,sans-serif';
  const words = String(f.title).split(' '), lines = [''];
  for (const w of words) { const t = (lines.at(-1) + ' ' + w).trim(); if (x.measureText(t).width > W - 120 && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = t; }
  const shown = lines.slice(0, 2); let y = H - 190 - (shown.length - 1) * 96;
  shown.forEach(l => { x.fillText(l, 60, y); y += 96; });
  x.font = '500 44px system-ui,sans-serif'; x.fillStyle = 'rgba(255,255,255,.75)';
  x.fillText([f.year, f.rating ? '★ ' + f.rating.toFixed(1) : '', genreNames(f)].filter(Boolean).join('  ·  '), 60, H - 100);
  if (item?.score) { x.fillStyle = scoreColor(item.score); x.beginPath(); x.arc(W - 150, 150, 90, 0, 7); x.fill(); x.fillStyle = '#000'; x.font = '800 96px system-ui,sans-serif'; x.textAlign = 'center'; x.fillText(item.score, W - 150, 185); x.textAlign = 'left'; }
  x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '600 34px system-ui,sans-serif'; x.fillText('MovieSwipe', 60, H - 44);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.9));
  if (!blob) return toast('Не удалось собрать картинку');
  const file = new File([blob], 'movieswipe.jpg', { type: 'image/jpeg' });
  try {
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: f.title });
  } catch (e) { if (e.name === 'AbortError') return; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'movieswipe-' + uid.replace(':', '-') + '.jpg'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  toast('Картинка сохранена');
}

/* ----- колокольчик: лист ожидания ----- */
const slimFilm = f => { const { uid, type, id, title, original, year, rating, genres, poster, countries, lang, date } = f; return { uid, type, id, title, original, year, rating, genres: genres || [], poster, countries, lang, date, since: Date.now() }; };

function toggleBell(uid) {
  const f = lookup(uid);
  if (!f) return;
  profile.waitlist = profile.waitlist || {};
  let on = !!profile.waitlist[uid];
  if (on) { delete profile.waitlist[uid]; on = false; toast('Убрал из ожидания'); }
  else if (f.date && f.date <= today()) { toast(f.type === 'tv' ? 'Сериал уже вышел' : 'Фильм уже вышел'); return; }
  else {
    profile.waitlist[uid] = slimFilm(f); on = true;
    toast(f.date ? `Сообщу о выходе: ${new Date(f.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Сообщу, когда появится дата выхода');
    if (globalThis.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
  }
  save(); syncWait();
  document.querySelectorAll(`[data-bell="${CSS.escape(uid)}"]`).forEach(b => {
    b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', on ? 'Убрать из ожидания' : 'Сообщить о выходе');
    if (on) { b.classList.remove('ring'); void b.offsetWidth; b.classList.add('ring'); }
  });
  if (!on) document.querySelector(`.item[data-wait="${CSS.escape(uid)}"]`)?.remove();
}

/* ----- вышло то, что ждали ----- */
function pushNotice(titles) {
  if (globalThis.Notification?.permission !== 'granted') return;
  navigator.serviceWorker?.ready.then(r => r.showNotification('MovieSwipe: вышло', { body: titles.slice(0, 3).join(', '), icon: 'assets/icons/apple-touch-icon.png', tag: 'ms-release' })).catch(() => {});
}
export function checkReleased() {
  if (!profile.done || new Date().getHours() < 9) return; // как и в Plant Glass: не будим ночью, сообщаем с утра
  const iso = ms => new Date(ms).toISOString().slice(0, 10), done = new Set(profile.notified || []);
  // 1. из «К просмотру» то, что вышло после добавления
  const out = listBy('want').filter(i => i.date && i.date <= today() && i.date > iso(i.at) && !done.has(i.uid));
  // 2. из листа ожидания: вышедшее переезжает в «К просмотру»
  const waited = Object.values(profile.waitlist || {}).filter(i => i.date && i.date <= today());
  waited.forEach(i => { delete profile.waitlist[i.uid]; if (!profile.items[i.uid]) mark(i, 'want'); });
  if (!out.length && !waited.length) return;
  profile.notified = [...done, ...out.map(i => i.uid)].slice(-200); save();
  const all = [...waited, ...out];
  toast(all.length === 1 ? `Вышло: ${all[0].title}` : `Вышло из ваших списков: ${all.length}`);
  if (waited.length || pref('notify')) pushNotice(all.map(i => i.title));
}

/* ---------- 8. резервная копия ---------- */
/* ----- файл для Telegram-бота и фоновая проверка ----- */
const waitDates = () => Object.values(profile.waitlist || {}).filter(i => i.date && i.date >= today());
function exportBot() {
  const items = waitDates().sort((a, b) => a.date.localeCompare(b.date))
    .map(i => ({ date: i.date, text: `${i.type === 'tv' ? 'Сериал' : 'Фильм'} «${i.title}»${i.year ? ` (${i.year})` : ''} выходит сегодня` }));
  if (!items.length) return toast('Сначала поставьте колокольчик на что-то из «Скоро»');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ items }, null, 1)], { type: 'application/json' }));
  link.download = 'movie-reminders.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
/** Список ожидания копируется в кэш, который видит сервис-воркер: так Chrome на Android может сообщить о выходе, когда приложение закрыто. */
export async function syncWait() {
  try {
    const c = await caches.open('ms-wait');
    await c.put('wait.json', new Response(JSON.stringify(waitDates().map(({ uid, title, date }) => ({ uid, title, date })))));
    const reg = await navigator.serviceWorker?.ready;
    if (waitDates().length) await reg?.periodicSync?.register('ms-release', { minInterval: 432e5 });
  } catch { /* нет кэша или фоновой проверки */ }
}

function exportProfile() {
  const data = JSON.stringify({ app: 'movieswipe', calibrated: profile.calibrated, items: profile.items, waitlist: profile.waitlist || {} });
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

/** «Буду смотреть» и «Смотрел» из значков вверху подробностей. */
function panelAct(b) {
  const f = lookup(b.dataset.uid), cur = profile.items[f.uid]?.action;
  if (b.dataset.act === 'want') {
    if (cur === 'want') return toast('Уже в «К просмотру»');
    mark(f, 'want'); b.setAttribute('aria-pressed', true); b.parentElement.querySelector('[data-act=watched]')?.setAttribute('aria-pressed', false);
    toast('Добавлено в «К просмотру»');
  } else {
    mark(f, 'watched'); b.closest('.sheet')?.remove(); askVerdict(f.uid);
  }
  ctx.redraw?.();
}

/* ---------- события ---------- */
export function initExtras(context) {
  ctx = context;
  document.addEventListener('click', e => {
    const s = e.target.closest('[data-share-card]');
    if (s) return shareCard(s.dataset.shareCard);
    const ac = e.target.closest('[data-act]');
    if (ac) return panelAct(ac);
    const bl = e.target.closest('[data-bell]');
    if (bl) return toggleBell(bl.dataset.bell);
    const p = e.target.closest('[data-person]');
    if (p) {
      if (p.closest('#found')) rememberPerson({ id: Number(p.dataset.person), name: p.dataset.name, photo: p.dataset.photo, known: p.dataset.known });
      personScreen(Number(p.dataset.person), p.dataset.name);
    }
  });
  document.addEventListener('visibilitychange', backgroundFresh);
  setTimeout(backgroundFresh, 6000);
  setTimeout(checkReleased, 2500);
  setTimeout(syncWait, 4000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkReleased());
  setInterval(checkReleased, 6e5);
  const leave = () => (profile.done ? ctx.go('deck') : location.reload());
  const actions = {
    ...duoActions({ setSwipe: ctx.setSwipe, setIdeas: list => { ideas = list; } }),
    back: () => ctx.go(document.getElementById('freshAll') ? 'fresh' : document.getElementById('taste') ? 'settings' : 'deck'), home: leave,
    bot: exportBot, freshRefresh, freshAll, taste: tasteScreen, recap: recapScreen,
    recent: v => { const q = (profile.recent || [])[v]; if (q) { document.getElementById('query').value = q; runSearch(q); } },
    clearRecent: () => { profile.recent = []; save(); renderFound(''); },
    news: () => { profile.newsSince = today(); save(); document.querySelector('.news')?.remove(); ctx.prepend(news); },
    search: searchScreen, tonight, suggest, share, export: exportProfile,
    time: v => { evening.time = v; tonight(); }, mood: v => { evening.mood = v; tonight(); },
    idea: v => details(ideas[v]),
    love: v => { const f = found[v]; mark(f, 'watched'); Object.assign(profile.items[f.uid], { fav: true, bad: false }); save(); renderFound(); toast('Учту во вкусе'); },
    keep: v => { mark(found[v], 'want'); renderFound(); toast('Добавлено в «К просмотру»'); },
    clearSeen: () => { profile.seenInSearch = []; profile.seenPeople = []; save(); renderFound(''); },
    accept: () => { ideas.filter(f => profile.items[f.uid]?.action !== 'want').forEach(f => mark(f, 'want')); toast('Список добавлен'); leave(); },
  };
  app.addEventListener('click', e => {
    // нажатие на строку списка открывает подробности (кнопки внутри строки работают как раньше)
    const row = e.target.closest('[data-open]');
    if (row && !e.target.closest('button,a')) {
      const film = lookup(row.dataset.open);
      if (row.closest('#found')) rememberSeen(film);
      return details(film);
    }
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
