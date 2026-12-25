import { GENRES } from './api/genres.js';
import { countryNames } from './api/countries.js';
import { BASE } from './api/catalog.js';
import { initExtras, listCard, showNews, checkSeasons, askVerdict, sharedList, showFresh } from './ui/extras.js';
import * as tmdb from './api/tmdb-client.js';
import { attachSwipe } from './swipe/swipe-engine.js';
import { initBack } from './ui/back.js';
import { nextBatch } from './recommendation/feed.js';
import { topGenres, mixGenres, MOODS } from './recommendation/engine.js';
import { profile, save, resetProfile, mark, forget, listBy, getToken, setToken, isHidden, pref } from './storage/local-storage.js';
import { cardHTML, backHTML, posterStyle, genreNames, esc, icon, brand, thumb, info, merge, adaptShade, lite, scoreColor } from './ui/card-renderer.js';
import { app, screen, onTab, toast } from './ui/screen-manager.js';

const LOW = 6;
/** Сколько карточек в калибровке: выбирается на первом экране. Старые профили продолжают с 50. */
const total = () => profile.calTotal || (profile.calibrated ? 50 : 30);

// Вправо — всегда «да», влево — всегда «нет», вверх — пропустить без влияния на вкус.
const SEEN = { action: 'watched', text: 'Уже смотрел', icon: 'eye' };
const PASS = { action: 'pass', text: 'Пропустить', icon: 'up' };
const NO = text => ({ action: 'skip', text, icon: 'x' });
const FAVOURITES = 5;
const MODES = {
  // калибровка проще основного подбора: нравится, не нравится, пропустить
  calibrate: { left: { action: 'skip', text: 'Не нравится', icon: 'x' }, up: { action: 'pass', text: 'Пропустить', icon: 'up' }, right: { action: 'like', text: 'Нравится', icon: 'heart' } },
  main: { left: NO('Не хочу'), up: PASS, down: SEEN, right: { action: 'want', text: 'Буду смотреть', icon: 'bookmark' } },
};

let queue = [], mode = 'main', swipe = null, last = null, count = 0, ticket = 0, tab = 'deck', loading = null;

function welcome() {
  screen(`<div class="center">
      <img class="hero-icon" src="assets/icons/icon.svg" alt="">
      <h1>Что посмотреть<br>сегодня вечером</h1>
      <p class="muted">Свайпайте фильмы и сериалы.<br>Подбор запоминает ваш вкус.</p>
    </div>
    <div style="padding-bottom:calc(env(safe-area-inset-bottom) + 22px);display:grid;gap:10px">
      <button class="btn primary" data-do="setup">Начать подбор</button>
      <button class="btn glass" data-do="settings">${getToken() ? 'Настройки' : 'Подключить TMDB'}</button>
      <p class="muted small-text" style="text-align:center">${getToken() ? 'Каталог TMDB подключён' : 'Без ключа работает демо-каталог'}</p>
    </div>`);
}

/** Первый экран: выбрать, насколько точно настроить подбор, или пропустить настройку. */
function setup() {
  const back = profile.done ? 'data-tab-go="settings"' : 'data-do="home"';
  const opt = (n, t, d) => `<button class="opt glass" data-cal="${n}"><b>${t}</b><span>${n} карточек · ${d}</span></button>`;
  screen(`<header><h2>Настроим подбор</h2><button class="round small glass" ${back} aria-label="Назад">${icon('left')}</button></header>
    <div class="scroll"><p class="muted">Отметьте несколько фильмов: нравится, не нравится или пропустить. Чем больше отметок, тем точнее лента.</p>
      <div class="opts">${opt(15, 'Быстро', 'около минуты')}${opt(30, 'Обычно', 'около двух минут')}${opt(50, 'Точно', 'около трёх минут')}</div>
      <p style="margin-top:18px"><button class="btn glass" style="width:100%" data-do="done">Пропустить, начать сразу</button></p>
      <p class="muted small-text" style="margin-top:8px;text-align:center">Подбор будет учиться сам по вашим свайпам. Настроить точнее можно позже в настройках.</p></div>`);
}

async function startCalibration() {
  mode = 'calibrate'; count = profile.calibrated; last = null; tab = 'deck'; queue = [];
  deckShell();
  const id = ++ticket;
  let pool = BASE;
  if (getToken()) {
    try { pool = await tmdb.loadCalibration(); }
    catch (e) { toast('TMDB недоступен. Показываю демо'); }
  }
  if (id !== ticket) return;
  // чередуем жанры, чтобы в калибровке было разнообразие
  const rest = pool.filter((f, i) => !profile.items[f.uid] && pool.findIndex(x => x.uid === f.uid) === i).sort(() => Math.random() - .5);
  queue = mixGenres(rest, total() - count);
  showCard();
}

/* ----- очередь переживает перезапуск: приложение открывается сразу с карточками, а новые догружаются в фоне ----- */
const QUEUE_KEY = 'movieswipe:queue';
const signature = () => JSON.stringify([profile.filters.type, profile.filters.sort, profile.filters.mood, profile.filters.genres, profile.filters.exclude, profile.filters.lang, getToken() ? 1 : 0]);
/** В память идут только настоящие карточки с обложкой: демо и карточки без постера после перезапуска выглядели бы пустыми. */
const storable = x => !!(x?.uid && x.title && x.poster && !String(x.uid).startsWith('demo:'));
function saveQueue() {
  if (mode !== 'main' || !queue.length) return;
  const good = queue.filter(storable);
  if (good.length < 3) { try { localStorage.removeItem(QUEUE_KEY); } catch { /* ничего */ } return; }
  const slim = good.slice(0, 10).map(({ uid, type, id, title, original, year, rating, genres, poster, countries, lang, date, why, note, length }) => ({ uid, type, id, title, original, year, rating, genres, poster, countries, lang, date, why, note, length }));
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify({ sig: signature(), at: Date.now(), films: slim })); } catch { /* места нет */ }
}
function savedQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY));
    if (!q || q.sig !== signature() || Date.now() - q.at > 36e5 * 36) return [];
    return q.films.filter(x => storable(x) && !profile.items[x.uid] && !isHidden(x.uid));
  } catch { return []; }
}
/** Заранее скачиваем обложки следующих карточек, чтобы они появлялись без паузы. */
const warm = list => list.slice(0, 4).forEach(f => { if (f.poster && !f.uid.startsWith('demo:')) new Image().src = tmdb.img(f.poster, 'w500'); });

async function startDeck() {
  mode = 'main'; queue = []; last = null; tab = 'deck'; loading = null;
  ticket++;
  deckShell();
  const saved = savedQueue();
  if (saved.length >= 3) {
    // показываем то, что уже было загружено, и дозагружаем остальное, пока человек смотрит первую карточку
    queue = saved; showCard(); refill().then(() => { warm(queue.slice(1)); saveQueue(); });
  } else {
    await refill();
    showCard();
    warm(queue.slice(1));
    saveQueue();
  }
  setTimeout(showNews, 2000);
}

/** Подгружает следующую порцию; одновременно идёт только одна загрузка. */
function refill() {
  if (loading) return loading;
  const id = ticket;
  const job = nextBatch(new Set(queue.map(x => x.uid))).then(({ batch, error }) => {
    if (id !== ticket) return;
    if (error) toast(error.message.startsWith('Ключ') ? error.message : 'TMDB недоступен. Показываю демо');
    const have = new Set(queue.map(x => x.uid));
    queue.push(...batch.filter(x => !have.has(x.uid) && (!isHidden(x.uid) || x.note.startsWith('Повтор'))));
  }).finally(() => { if (loading === job) loading = null; });
  return loading = job;
}

function deckShell() {
  const f = profile.filters, calibrating = mode === 'calibrate';
  const seg = [['movie', 'Фильмы'], ['tv', 'Сериалы'], ['all', 'Всё']].map(([v, t]) => `<button data-type="${v}" aria-pressed="${f.type === v}">${t}</button>`).join('');
  const cur = f.mood || f.sort, opt = ([v, t]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${t}</option>`;
  const sorts = [['random', 'Для вас'], ['rating', 'Рейтинг'], ['date', 'Новинки']].map(opt).join('')
    + `<optgroup label="Под настроение">${Object.entries(MOODS).map(([k, [t]]) => opt(['mood:' + k, t]).replace(`"mood:${k}" ${cur === 'mood:' + k ? 'selected' : ''}`, `"mood:${k}" ${cur === k ? 'selected' : ''}`)).join('')}</optgroup>`;
  screen(`<header>${brand}${calibrating ? '<span class="muted" id="counter"></span>' : `<div class="tools">
      <button class="round small glass" data-x="search" aria-label="Поиск">${icon('search')}</button>
      <button class="round small glass" data-x="tonight" aria-label="Что на сегодня">${icon('moon')}</button>
      <button class="round small glass" data-x="duo" aria-label="Вечер вдвоём">${icon('duo')}</button></div>`}</header>
    ${calibrating ? '<div class="bar"><i id="bar"></i></div>' : `<div class="filters"><div class="seg glass">${seg}</div><select id="sort" class="glass" aria-label="Сортировка">${sorts}</select></div>`}
    <div class="stage" id="stage"><div class="skeleton"></div></div>
    <div class="actions ${calibrating ? 'no-tabs' : ''}" id="actions"></div>`, calibrating ? null : 'deck');
  const labels = MODES[mode];
  const button = dir => `<div class="act"><button class="round ${dir === 'right' ? 'primary' : 'glass'}" data-swipe="${dir}" aria-label="${labels[dir].text}">${icon(labels[dir].icon)}</button><span>${labels[dir].text}</span></div>`;
  document.getElementById('actions').innerHTML = `${['left', 'up', 'down', 'right'].filter(d => labels[d]).map(button).join('')}
    <div class="act undo"><button class="round small glass" data-do="undo" aria-label="Отменить">${icon('undo')}</button></div>`;
}

const underHTML = f => cardHTML(f, MODES[mode]).replace('class="card"', 'class="card under" aria-hidden="true" inert');

function showCard() {
  const stage = document.getElementById('stage');
  if (!stage) return;
  swipe = null;
  if (mode === 'calibrate') {
    if (!queue.length || count >= total()) return favourites();
    document.getElementById('bar').style.width = count / total() * 100 + '%';
    document.getElementById('counter').textContent = `${count + 1} из ${total()}`;
  }
  const film = queue[0];
  if (!film) { stage.innerHTML = '<div class="skeleton"></div>'; return; }
  const under = queue[1] ? underHTML(queue[1]) : '';
  stage.innerHTML = under + cardHTML(film, MODES[mode]);
  const card = stage.lastElementChild;
  showHint(stage);
  adaptShade(card, film);
  if (queue[1]) adaptShade(stage.querySelector('.under'), queue[1]);
  showCountry(film, card);
  applyCover(card, film);
  prefetchCovers(queue.slice(1, 9));
  warm(queue.slice(1));
  saveQueue();
  if (getToken() && !film.uid.startsWith('demo:') && !film.full) setTimeout(() => tmdb.loadDetails(film).catch(() => {}), 700);
  if (queue[1]) applyCover(stage.querySelector('.under'), queue[1]);
  if (queue[1]) showCountry(queue[1], stage.querySelector('.under'));
  card.classList.add('enter');
  card.addEventListener('animationend', () => card.classList.remove('enter'), { once: true });
  swipe = attachSwipe(card, { onSwipe: dir => commit(film, dir), onTap: () => flip(card, film) });
  card.addEventListener('click', e => { if (e.target.closest('[data-unflip]')) card.classList.remove('flipped'); });
  card.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === card) flip(card, film); });
}

/** Обложка на языке оригинала, если выбрано в настройках; без неё остаётся обычная. */
function showPoster(card, film, path) {
  if (!card?.isConnected || !path) return;
  film.poster = path;
  card.querySelector('.poster').style.backgroundImage = `url('${tmdb.img(path, 'w500')}')`;
  const bg = card.querySelector('.back-bg');
  if (bg) bg.style.backgroundImage = `url('${tmdb.img(path, 'w200')}')`;
}
/** Заранее узнаём оригинальные обложки ближайших карточек, чтобы они не подгружались на глазах. */
const prefetchCovers = list => { if (pref('cover', 'ru') === 'orig' && getToken()) list.filter(f => f.poster && !f.uid.startsWith('demo:')).slice(0, 8).forEach(f => tmdb.originalPoster(f).catch(() => {})); };
async function applyCover(card, film) {
  if (!card || !film.poster || film.uid.startsWith('demo:') || !getToken()) return;
  film.ruPoster ??= film.poster;
  if (pref('cover', 'ru') !== 'orig') return film.poster === film.ruPoster ? undefined : showPoster(card, film, film.ruPoster);
  try {
    const path = await tmdb.originalPoster(film);
    if (!path || path === film.poster || !card.isConnected) return;
    film.poster = path;
    const url = `url('${tmdb.img(path, 'w500')}')`;
    card.querySelector('.poster').style.backgroundImage = url;
    card.querySelector('.back-bg').style.backgroundImage = `url('${tmdb.img(path, 'w200')}')`;
    adaptShade(card, film);
  } catch { /* остаётся обычная обложка */ }
}

/** Подсказка о свайпах: по одному разу для калибровки и для подбора. */
function showHint(stage) {
  if (profile.hints?.[mode]) return;
  const rows = ['right', 'left', 'up', 'down'].filter(d => MODES[mode][d])
    .map(d => `<li class="${d}">${icon(d === 'up' ? 'up' : d === 'down' ? 'down' : d === 'left' ? 'left' : 'right')}<span>${{ right: 'Вправо', left: 'Влево', up: 'Вверх', down: 'Вниз' }[d]}</span><b>${MODES[mode][d].text}</b></li>`).join('');
  stage.insertAdjacentHTML('beforeend', `<button class="hint glass" aria-label="Подсказка о свайпах. Нажмите, чтобы закрыть"><i class="finger"></i><ul>${rows}</ul><em>Нажмите, чтобы начать</em></button>`);
  const hint = stage.lastElementChild;
  hint.addEventListener('click', () => { hintSeen(); hint.remove(); });
}
const hintSeen = () => { profile.hints = { ...profile.hints, [mode]: true }; save(); };

async function flip(card, film) {
  const inner = card.querySelector('.back-inner');
  if (!card.classList.toggle('flipped') || inner.dataset.ready) return;
  const demo = film.uid.startsWith('demo:'), have = demo || film.full, acts = mode === 'main' ? 'swipe' : 'none';
  inner.innerHTML = backHTML(film, have ? (demo || !getToken() ? film : lite(film)) : null, '', acts);
  if (demo || (have && !getToken())) { inner.dataset.ready = 1; return; }
  // с ключом TMDB подгружаем и то, чего нет в каталоге: фото людей, трейлер, где посмотреть
  try { inner.innerHTML = backHTML(film, merge(have ? film : null, await tmdb.loadDetails(film)), '', acts); inner.dataset.ready = 1; }
  catch { if (have) { inner.innerHTML = backHTML(film, film, '', acts); inner.dataset.ready = 1; } else inner.innerHTML = backHTML(film, null, 'Не удалось загрузить подробности. Переверните карточку ещё раз.'); }
}

async function commit(film, dir) {
  if (queue[0] !== film || !document.getElementById('stage') || !MODES[mode][dir]) return;
  const { action } = MODES[mode][dir];
  hintSeen();
  last = { film, previous: profile.items[film.uid] };
  if (mode === 'calibrate') profile.calibrated = count + 1;
  mark(film, action);
  if (mode === 'calibrate' && action === 'pass') { profile.items[film.uid].cal = true; save(); }
  // люди нужны и для «Не хочу»: так лента перестаёт предлагать то, что вы отклоняли
  if (action === 'want' || (action === 'skip' && mode === 'main')) learnPeople(film.uid);
  queue.shift(); count++;
  if (action === 'want') toast('Добавлено в «К просмотру»');
  if (action === 'watched' && mode === 'main') setTimeout(() => askVerdict(film.uid), 420);
  if (mode === 'main') {
    // свежую порцию берём заранее, чтобы лента не останавливалась
    if (!queue.length) { showCard(); await refill(); }
    else if (queue.length < LOW) refill().then(() => { if (queue.length === 2) showUnder(); });
  }
  showCard();
}

/** Дописывает страну на карточку, когда TMDB её вернёт. */
async function showCountry(film, card) {
  if (!card || film.countries?.length || film.uid.startsWith('demo:')) return;
  try { film.countries = await tmdb.loadCountries(film); } catch { return; }
  card.querySelector('.country').textContent = countryNames(film.countries.slice(0, 1));
  const saved = profile.items[film.uid];
  if (saved) { saved.countries = film.countries; save(); }
}

/** Дозагружает режиссёров и актёров для того, что понравилось. */
async function learnPeople(uid) {
  if (profile.prefs.freeze) return;
  const item = profile.items[uid];
  if (!item || item.people?.length || uid.startsWith('demo:') || !getToken()) return;
  try {
    const people = await tmdb.loadPeople(item);
    if (profile.items[uid]) { profile.items[uid].people = people; save(); }
  } catch { /* вкус по людям просто останется без этого фильма */ }
}

function showUnder() {
  const stage = document.getElementById('stage');
  if (stage && queue[1] && !stage.querySelector('.under')) stage.insertAdjacentHTML('afterbegin', underHTML(queue[1]));
}

function undo() {
  if (!last) return toast('Отменять нечего');
  const { film, previous } = last;
  if (previous) { profile.items[film.uid] = previous; save(); } else forget(film.uid);
  if (mode === 'calibrate') { profile.calibrated = count - 1; save(); }
  queue.unshift(film); last = null; count--;
  showCard();
}

function genreChips() {
  return Object.entries(GENRES).map(([k, t]) => `<button data-genre="${k}" aria-pressed="${profile.filters.genres.includes(k)}">${t}</button>`).join('');
}
function rangeFields() {
  const f = profile.filters;
  return `<h3>Годы выхода</h3><div class="row"><input type="number" id="from" value="${f.from}" min="1900" max="2100" inputmode="numeric" aria-label="С года"><input type="number" id="to" value="${f.to}" min="1900" max="2100" inputmode="numeric" aria-label="По год"></div>
    <h3>Минимальный рейтинг</h3><select id="min">${[0, 6, 7, 7.5, 8].map(v => `<option value="${v}" ${f.min === v ? 'selected' : ''}>${v ? 'От ' + v.toFixed(1) : 'Любой'}</option>`).join('')}</select>`;
}

function favourites() {
  const items = listBy('watched');
  if (!items.length) return preferences();
  ticket++; swipe = null;
  screen(`<header>${brand}</header><div class="scroll">
    <h2>Что из этого понравилось?</h2><p class="muted">Выберите до ${FAVOURITES}. Так подбор поймёт вкус точнее.</p>
    <div class="grid">${items.map(i => `<button class="pick" data-fav="${i.uid}" aria-pressed="${!!i.fav}">
      <span class="poster-mini" style="${posterStyle(i, 'w342')}">${icon('heart')}</span><span>${esc(i.title)}</span></button>`).join('')}</div></div>
    <div class="dock"><button class="btn primary" data-do="preferences" id="fav-done"></button></div>`);
  favouriteCount();
}

function favouriteCount() {
  const n = listBy('watched').filter(i => i.fav).length;
  const button = document.getElementById('fav-done');
  if (button) button.textContent = n ? `Дальше · выбрано ${n} из ${FAVOURITES}` : 'Ничего из этого';
}

function toggleFavourite(button) {
  const item = profile.items[button.dataset.fav];
  const limited = document.getElementById('fav-done');
  if (!item.fav && limited && listBy('watched').filter(i => i.fav).length >= FAVOURITES) return toast(`Не больше ${FAVOURITES}`);
  item.fav = !item.fav; item.bad = false; save();
  if (item.fav) learnPeople(item.uid);
  button.setAttribute('aria-pressed', item.fav);
  favouriteCount();
}

function preferences() {
  ticket++; swipe = null;
  const taste = topGenres().map(g => GENRES[g]);
  screen(`<header>${brand}</header><div class="scroll">
    <h2>Подбор готов</h2>
    <div class="panel glass" style="margin:14px 0"><p class="muted small-text">${taste.length ? 'Судя по ответам, вам ближе' : 'Явных предпочтений пока нет, начнём с популярного'}</p>
      ${taste.length ? `<h2>${esc(taste.join(', '))}</h2>` : ''}</div>
    <button class="btn primary" style="width:100%" data-do="done">Показать подборку</button>
    <p class="muted small-text" style="margin-top:22px">Фильтры ниже необязательны.</p>
    <h3>Жанры</h3><div class="chips">${genreChips()}</div>${rangeFields()}</div>`);
}

const LIST_SECS = [['l:movie', 'Фильмы', 'film'], ['l:tv', 'Сериалы', 'tv'], ['l:wait', 'Жду выхода', 'bell']];
const listItems = key => key === 'l:wait' ? Object.values(profile.waitlist || {}).sort((a, b) => (a.date || '9').localeCompare(b.date || '9'))
  : listBy('want').filter(i => (i.type === 'tv') === (key === 'l:tv'));
const listCells = key => listItems(key).map(i => listCard(i, key === 'l:wait' ? 'wait' : 'want')).join('');
const cellsFor = key => key.startsWith('l:') ? listCells(key) : histCells(key);
let listInit = false;

/** Убирает карточку из списка на месте, без перерисовки: прокрутка остаётся. */
function dropListCard(uid) {
  const cell = document.querySelector(`.lcard[data-open="${CSS.escape(uid)}"]`);
  const sec = cell?.closest('.hsec');
  cell?.remove();
  if (sec) { const n = sec.querySelectorAll('.lcard').length; if (!n) sec.remove(); else sec.querySelector('.hhead em').textContent = n; }
  const t = document.getElementById('listTotal'); if (t) t.textContent = listBy('want').length;
  if (!document.querySelector('.hsec')) watchlist();
}

function watchlist() {
  const groups = LIST_SECS.map(([k, t, ic]) => [k, t, ic, listItems(k).length]).filter(g => g[3]);
  if (!listInit && groups.length) { listInit = true; openSections.add(groups[0][0]); }
  const total = listBy('want').length;
  screen(`<header><h2>К просмотру</h2><div class="tools"><span class="muted" id="listTotal">${total}</span>
      <button class="round small glass" data-x="search" aria-label="Поиск">${icon('search')}</button>
      ${total ? `<button class="round small glass" data-x="share" aria-label="Поделиться списком">${icon('share')}</button>` : ''}</div></header><div class="scroll">
    ${groups.map(([k, t, ic, n]) => `<section class="hsec ${openSections.has(k) ? 'open' : ''}" data-key="${k}">
      <button class="hhead glass" data-sec="${k}" aria-expanded="${openSections.has(k)}">${icon(ic)}<span>${t}</span><em>${n}</em><svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.500l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="hbody"><div class="hgrid lgrid">${openSections.has(k) ? listCells(k) : ''}</div></div></section>`).join('')
    || '<p class="muted">Пока пусто. Свайпните карточку вправо, чтобы отложить, или нажмите колокольчик на карточке, чтобы дождаться выхода.</p>'}</div>`, 'list');
  checkSeasons(() => { if (tab === 'list' && document.querySelector('[data-x=share]')) watchlist(); });
}

const SECTIONS = [['want', 'Буду смотреть', 'bookmark'], ['watched', 'Уже смотрел', 'eye'], ['like', 'Нравится', 'heart'], ['skip', 'Не хочу', 'x'], ['pass', 'Пропущено', 'up']];
const openSections = new Set();
let sectionsInit = false;

/** Обложки раздела сеткой 4 в ряд. Строятся только когда раздел раскрыт, чтобы не грузить сотни картинок сразу. */
const histCells = key => listBy(key).map(i => `<div class="hcell" data-open="${esc(i.uid)}">
  <div class="hp" style="${posterStyle(i, 'w154')}">${i.score ? `<span class="score-chip" style="--c:${scoreColor(i.score)}">${i.score}</span>` : ''}${i.fav ? `<span class="hfav">${icon('heart')}</span>` : ''}</div>
  <b>${esc(i.title)}</b></div>`).join('');

function history() {
  const groups = SECTIONS.map(([k, t, ic]) => [k, t, ic, listBy(k).length]).filter(g => g[3]);
  if (!sectionsInit && groups.length) { sectionsInit = true; openSections.add(groups[0][0]); }
  screen(`<header><h2>История</h2><span class="muted">${groups.reduce((n, g) => n + g[3], 0)}</span></header>
    <div class="scroll">${groups.map(([k, t, ic, n]) => `<section class="hsec ${openSections.has(k) ? 'open' : ''}" data-key="${k}">
      <button class="hhead glass" data-sec="${k}" aria-expanded="${openSections.has(k)}">${icon(ic)}<span>${t}</span><em>${n}</em><svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.500l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="hbody"><div class="hgrid">${openSections.has(k) ? histCells(k) : ''}</div></div></section>`).join('')
    || '<p class="muted">Здесь появятся ваши свайпы.</p>'}</div>`, 'history');
}

const seg = (key, list, def) => `<div class="chips">${list.map(([v, t]) => `<button data-pref="${key}" data-val="${v}" aria-pressed="${pref(key, def) === v}">${t}</button>`).join('')}</div>`;
const toggle = (key, title, note) => `<div class="panel glass toggle"><div><b>${title}</b><p class="muted small-text">${note}</p></div><button class="switch" data-toggle="${key}" role="switch" aria-checked="${!!pref(key, false)}" aria-label="${title}"></button></div>`;
const applyLook = () => { document.documentElement.dataset.density = pref('density', 'full'); };

function settings() {
  screen(`<header><h2>Настройки</h2>${profile.done ? '' : '<button class="btn glass" data-do="home">Назад</button>'}</header><div class="scroll">
    <button class="btn glass" style="width:100%;margin-bottom:8px" data-x="taste">Ваш вкус</button>
    <button class="btn glass" style="width:100%;margin-bottom:12px" data-do="setup">Подстроить подбор заново</button>
    <div class="panel glass"><b>Каталог TMDB</b>
      <p class="muted small-text">Вставьте API Key или Read Access Token с themoviedb.org → Settings → API. Ключ хранится только на этом устройстве.</p>
      <input type="text" id="token" value="${esc(getToken())}" placeholder="Ключ TMDB" autocomplete="off" spellcheck="false" style="margin:12px 0">
      <button class="btn primary" style="width:100%" data-do="token">Сохранить</button></div>
    <h3>Подбор</h3>
    <div class="panel glass"><b>Привычное ↔ Неожиданное</b>
      <input type="range" id="novelty" min="0" max="100" step="10" value="${pref('novelty', 30)}" aria-label="Привычное или неожиданное">
      <div class="row between small-text muted"><span>Привычное</span><span>Неожиданное</span></div></div>
    ${toggle('freeze', 'Заморозить обучение', 'Новые отметки пока не влияют на вкус: удобно, если смотрите за кого-то.')}
    <button class="btn glass" style="width:100%;margin:8px 0" data-do="resetTaste">Сбросить вкус (история останется)</button>
    <h3>Не показывать жанры</h3><div class="chips">${Object.entries(GENRES).map(([k, t]) => `<button data-xgenre="${k}" aria-pressed="${profile.filters.exclude.includes(k)}">${t}</button>`).join('')}</div>
    <h3>Язык оригинала</h3><div class="chips">${[['', 'Любой'], ['ru', 'Русский'], ['en', 'Английский'], ['ko', 'Корейский'], ['ja', 'Японский'], ['fr', 'Французский'], ['es', 'Испанский']].map(([v, t]) => `<button data-lang="${v}" aria-pressed="${profile.filters.lang === v}">${t}</button>`).join('')}</div>
    <h3>Внешний вид</h3>
    <p class="muted small-text">Обложка</p>${seg('cover', [['ru', 'Русская'], ['orig', 'Оригинальная']], 'ru')}
    <p class="muted small-text">Название на карточке</p>${seg('titles', [['ru', 'Русское'], ['orig', 'Оригинальное']], 'ru')}
    <p class="muted small-text">Подробность карточки</p>${seg('density', [['full', 'Полная'], ['compact', 'Короткая'], ['min', 'Только название']], 'full')}
    <p class="muted small-text">Качество картинок</p>${seg('quality', [['save', 'Экономия'], ['auto', 'Обычное'], ['max', 'Максимум']], 'auto')}
    ${toggle('hideWant', 'Скрывать «Буду смотреть» в Новинках', 'Фильмы из вашего списка не будут повторяться в каруселях.')}
    ${toggle('notify', 'Сообщать о выходе', 'Когда выходит фильм из «К просмотру» или «Жду выхода». Приходит при открытии приложения; на Android в установленном приложении иногда и без открытия.')}
    <h3>Telegram</h3><button class="btn glass" style="width:100%" data-x="bot">Файл для Telegram-бота</button>
    <p class="muted small-text">Необязательно: нужен только если хотите сообщения, даже когда приложение давно не запускали. Как подключить, написано в README.</p>
    <h3>Итоги</h3><button class="btn glass" style="width:100%" data-x="recap">Ваш год в кино</button>
    <h3>Трейлеры</h3><div class="chips">${[['auto', 'Авто'], ['always', 'Всегда'], ['off', 'Выключены']].map(([v, t]) => `<button data-trailer-mode="${v}" aria-pressed="${(profile.trailer || 'auto') === v}">${t}</button>`).join('')}</div>
    <p class="muted small-text">Авто: не запускать на мобильной сети, при экономии трафика и при «уменьшении движения».</p>
    <h3>Жанры</h3><div class="chips">${genreChips()}</div>${rangeFields()}
    <h3>Резервная копия</h3><div class="row"><button class="btn glass" data-x="export">Сохранить в файл</button><label class="btn glass">Загрузить<input type="file" id="import" accept=".json,application/json" hidden></label></div>
    <p style="margin-top:22px"><button class="btn glass" style="width:100%" data-do="reset">${icon('trash')}Начать заново</button></p>
    <p class="muted small-text" style="margin-top:16px">This product uses the TMDB API but is not endorsed or certified by TMDB.</p></div>`, profile.done ? 'settings' : null);
}

const go = name => {
  ticket++; swipe = null; tab = name;
  ({ deck: startDeck, fresh: showFresh, list: watchlist, history, settings })[name]();
};

const actions = {
  start: startCalibration, setup,
  done: () => { profile.done = true; save(); go('deck'); },
  undo, settings, preferences, home: welcome,
  token: async () => {
    const value = document.getElementById('token').value.trim();
    if (value) {
      try { await tmdb.checkToken(value); }
      catch (e) { return toast(e.message.startsWith('Ключ') ? e.message : 'Нет связи с TMDB, ключ не проверен'); }
    }
    setToken(value); toast(value ? 'TMDB подключён' : 'Ключ удалён');
    profile.done ? go('deck') : welcome();
  },
  resetTaste: () => { if (confirm('Забыть, что вы любите? История и списки останутся.')) { profile.tasteSince = Date.now(); save(); toast('Вкус сброшен: подбор учится заново'); } },
  reset: () => { if (confirm('Очистить вкусы, историю и список?')) { resetProfile(); welcome(); } },
};

async function flip2(b, key) {
  const on = b.getAttribute('aria-checked') !== 'true';
  if (key === 'notify' && on) {
    const ok = globalThis.Notification && (Notification.permission === 'granted' || await Notification.requestPermission() === 'granted');
    if (!ok) return toast('Уведомления не разрешены в браузере');
  }
  profile.prefs[key] = on; save(); b.setAttribute('aria-checked', on);
}

export function start() {
  applyLook();
  initBack();
  app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.do) actions[d.do]();
    else if (d.cal) { profile.calTotal = Number(d.cal); profile.calibrated = 0; save(); startCalibration(); }
    else if (d.swipe) swipe?.fly(d.swipe);
    else if (d.fav) toggleFavourite(b);
    else if (d.verdict) askVerdict(d.verdict);
    else if (d.trailerMode) { profile.trailer = d.trailerMode; save(); b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (d.pref) { profile.prefs[d.pref] = d.val; save(); applyLook(); if (d.pref === 'cover' && d.val === 'orig') { toast(getToken() ? 'Оригинальные обложки подгрузятся в подборе' : 'Нужен ключ TMDB'); prefetchCovers(queue); } b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (d.toggle) flip2(b, d.toggle);
    else if (d.xgenre) { const x = profile.filters.exclude, i = x.indexOf(d.xgenre); i < 0 ? x.push(d.xgenre) : x.splice(i, 1); b.setAttribute('aria-pressed', i < 0); save(); }
    else if (d.lang !== undefined) { profile.filters.lang = d.lang; save(); b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (d.tabGo) go(d.tabGo);
    else if (d.type) { profile.filters.type = d.type; save(); startDeck(); }
    else if (d.genre) {
      const g = profile.filters.genres, i = g.indexOf(d.genre);
      i < 0 ? g.push(d.genre) : g.splice(i, 1);
      b.setAttribute('aria-pressed', i < 0); save();
    }
    else if (d.sec) {
      const sec = b.closest('.hsec'), open = !sec.classList.contains('open');
      open ? openSections.add(d.sec) : openSections.delete(d.sec);
      if (open && !sec.querySelector('.hgrid').children.length) sec.querySelector('.hgrid').innerHTML = cellsFor(d.sec);
      sec.classList.toggle('open', open); b.setAttribute('aria-expanded', open);
    }
    else if (d.seen) { const seen = profile.items[d.seen]; mark(seen, 'watched'); dropListCard(d.seen); askVerdict(d.seen); learnPeople(d.seen); }
    else if (d.remove) { forget(d.remove); tab === 'list' ? dropListCard(d.remove) : history(); }
  });
  app.addEventListener('change', e => {
    const { id, value } = e.target;
    if (id === 'sort') {
      const mood = value.startsWith('mood:') ? value.slice(5) : '';
      profile.filters.mood = mood; profile.filters.sort = mood ? 'random' : value; save(); startDeck();
    }
    else if (id === 'novelty') { profile.prefs.novelty = Number(value); save(); }
    else if (['from', 'to', 'min'].includes(id)) { profile.filters[id] = Number(value); save(); }
  });
  addEventListener('keydown', e => {
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up' }[e.key];
    if (dir && swipe && !e.target.closest('input,select') && !document.querySelector('.card.flipped')) { e.preventDefault(); swipe.fly(dir); }
  });
  onTab(go);
  initExtras({
    go, learn: learnPeople,
    setSwipe: s => { swipe = s; ticket++; },
    prepend: films => { queue = [...films, ...queue.filter(x => !films.some(n => n.uid === x.uid))]; showCard(); },
    onDeck: () => tab === 'deck' && mode === 'main',
    redraw: () => { if (tab === 'list') watchlist(); else if (tab === 'history') history(); },
  });
  if (sharedList()) return;
  if (profile.done) go('deck');
  else if (profile.calibrated) startCalibration();
  else welcome();
}
