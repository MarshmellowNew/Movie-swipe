import { GENRES } from './api/genres.js';
import { countryNames } from './api/countries.js';
import { BASE } from './api/catalog.js';
import { initExtras, showNews, checkSeasons, askVerdict, sharedList, showFresh } from './ui/extras.js';
import * as tmdb from './api/tmdb-client.js';
import { attachSwipe } from './swipe/swipe-engine.js';
import { initBack } from './ui/back.js';
import { nextBatch } from './recommendation/feed.js';
import { topGenres, mixGenres } from './recommendation/engine.js';
import { profile, save, resetProfile, mark, forget, listBy, getToken, setToken, isHidden } from './storage/local-storage.js';
import { cardHTML, backHTML, posterStyle, genreNames, esc, icon, brand, thumb, info, merge, adaptShade, lite } from './ui/card-renderer.js';
import { app, screen, onTab, toast } from './ui/screen-manager.js';

const CALIBRATION = 50, LOW = 6;

// Вправо — всегда «да», влево — всегда «нет», вверх — пропустить без влияния на вкус.
const SEEN = { action: 'watched', text: 'Уже смотрел', icon: 'eye' };
const PASS = { action: 'pass', text: 'Пропустить', icon: 'up' };
const NO = text => ({ action: 'skip', text, icon: 'x' });
const FAVOURITES = 5;
const MODES = {
  calibrate: { left: NO('Не интересно'), up: PASS, right: SEEN },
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
      <button class="btn primary" data-do="start">Начать подбор</button>
      <button class="btn glass" data-do="settings">${getToken() ? 'Настройки' : 'Подключить TMDB'}</button>
      <p class="muted small-text" style="text-align:center">${getToken() ? 'Каталог TMDB подключён' : 'Без ключа работает демо-каталог'}</p>
    </div>`);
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
  queue = mixGenres(rest, CALIBRATION - count);
  showCard();
}

async function startDeck() {
  mode = 'main'; queue = []; last = null; tab = 'deck'; loading = null;
  ticket++;
  deckShell();
  await refill();
  showCard();
  showNews();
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
  const sorts = [['random', 'Для вас'], ['rating', 'Рейтинг'], ['date', 'Новинки']].map(([v, t]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${t}</option>`).join('');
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
    if (!queue.length || count >= CALIBRATION) return favourites();
    document.getElementById('bar').style.width = count / CALIBRATION * 100 + '%';
    document.getElementById('counter').textContent = `${count + 1} из ${CALIBRATION}`;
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
  if (queue[1]) showCountry(queue[1], stage.querySelector('.under'));
  card.classList.add('enter');
  card.addEventListener('animationend', () => card.classList.remove('enter'), { once: true });
  swipe = attachSwipe(card, { onSwipe: dir => commit(film, dir), onTap: () => flip(card, film) });
  card.addEventListener('click', e => { if (e.target.closest('[data-unflip]')) card.classList.remove('flipped'); });
  card.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === card) flip(card, film); });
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
  const demo = film.uid.startsWith('demo:'), have = demo || film.full;
  inner.innerHTML = backHTML(film, have ? (demo || !getToken() ? film : lite(film)) : null);
  if (demo || (have && !getToken())) { inner.dataset.ready = 1; return; }
  // с ключом TMDB подгружаем и то, чего нет в каталоге: фото людей, трейлер, где посмотреть
  try { inner.innerHTML = backHTML(film, merge(have ? film : null, await tmdb.loadDetails(film))); inner.dataset.ready = 1; }
  catch { if (have) { inner.innerHTML = backHTML(film, film); inner.dataset.ready = 1; } else inner.innerHTML = backHTML(film, null, 'Не удалось загрузить подробности. Переверните карточку ещё раз.'); }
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

function watchlist() {
  const items = listBy('want');
  screen(`<header><h2>К просмотру</h2><div class="tools"><span class="muted">${items.length}</span>
      <button class="round small glass" data-x="search" aria-label="Поиск">${icon('search')}</button>
      ${items.length ? `<button class="round small glass" data-x="share" aria-label="Поделиться списком">${icon('share')}</button>` : ''}</div></header><div class="scroll">
    ${items.map(i => `<div class="item glass" data-open="${i.uid}">${thumb(i)}${info(i, [i.newSeason && 'Новый сезон', countryNames(i.countries), genreNames(i)].filter(Boolean).join(' · '))}
      <button data-seen="${i.uid}" aria-label="Посмотрел">${icon('check')}</button>
      <button data-remove="${i.uid}" aria-label="Убрать">${icon('trash')}</button></div>`).join('')
    || '<p class="muted">Пока пусто. Свайпните карточку вправо, чтобы отложить.</p>'}</div>`, 'list');
  checkSeasons(() => { if (tab === 'list' && document.querySelector('[data-x=share]')) watchlist(); });
}

let historyFilter = '';
function history() {
  const names = { want: 'Буду смотреть', skip: 'Не хочу', watched: 'Уже смотрел', like: 'Интересно', pass: 'Пропущено' };
  const items = historyFilter ? listBy(historyFilter) : listBy();
  screen(`<header><h2>История</h2><span class="muted">${items.length}</span></header>
    <div class="chips" style="margin-bottom:14px">${[['', 'Все'], ...Object.entries(names).filter(([k]) => k !== 'like' || listBy('like').length)].map(([k, t]) => `<button data-history="${k}" aria-pressed="${historyFilter === k}">${t}</button>`).join('')}</div>
    <div class="scroll">${items.map(i => `<div class="item glass" data-open="${i.uid}">${thumb(i)}${info(i, i.action === 'watched' ? (i.fav ? 'Любимое' : i.bad ? 'Не понравилось' : 'Смотрел · оцените') : names[i.action])}
      ${i.action === 'watched' ? `<button data-fav="${i.uid}" aria-pressed="${!!i.fav}" aria-label="Понравилось">${icon('heart')}</button>
      <button data-verdict="${i.uid}" aria-label="Оценить">${icon('star')}</button>` : ''}
      <button data-remove="${i.uid}" aria-label="Вернуть в подбор">${icon('undo')}</button></div>`).join('')
    || '<p class="muted">Здесь появятся ваши свайпы.</p>'}</div>`, 'history');
}

function settings() {
  screen(`<header><h2>Настройки</h2>${profile.done ? '' : '<button class="btn glass" data-do="home">Назад</button>'}</header><div class="scroll">
    <button class="btn glass" style="width:100%;margin-bottom:12px" data-x="taste">Ваш вкус</button>
    <div class="panel glass"><b>Каталог TMDB</b>
      <p class="muted small-text">Вставьте API Key или Read Access Token с themoviedb.org → Settings → API. Ключ хранится только на этом устройстве.</p>
      <input type="text" id="token" value="${esc(getToken())}" placeholder="Ключ TMDB" autocomplete="off" spellcheck="false" style="margin:12px 0">
      <button class="btn primary" style="width:100%" data-do="token">Сохранить</button></div>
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
  start: startCalibration,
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
  reset: () => { if (confirm('Очистить вкусы, историю и список?')) { resetProfile(); welcome(); } },
};

export function start() {
  initBack();
  app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.do) actions[d.do]();
    else if (d.swipe) swipe?.fly(d.swipe);
    else if (d.fav) toggleFavourite(b);
    else if (d.verdict) askVerdict(d.verdict);
    else if (d.trailerMode) { profile.trailer = d.trailerMode; save(); b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (d.tabGo) go(d.tabGo);
    else if (d.type) { profile.filters.type = d.type; save(); startDeck(); }
    else if (d.genre) {
      const g = profile.filters.genres, i = g.indexOf(d.genre);
      i < 0 ? g.push(d.genre) : g.splice(i, 1);
      b.setAttribute('aria-pressed', i < 0); save();
    }
    else if (d.history !== undefined) { historyFilter = d.history; history(); }
    else if (d.seen) { const seen = profile.items[d.seen]; mark(seen, 'watched'); watchlist(); askVerdict(d.seen); learnPeople(d.seen); }
    else if (d.remove) { forget(d.remove); tab === 'list' ? watchlist() : history(); }
  });
  app.addEventListener('change', e => {
    const { id, value } = e.target;
    if (id === 'sort') { profile.filters.sort = value; save(); startDeck(); }
    else if (['from', 'to', 'min'].includes(id)) { profile.filters[id] = Number(value); save(); }
  });
  addEventListener('keydown', e => {
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up' }[e.key];
    if (dir && swipe && !e.target.closest('input,select') && !document.querySelector('.card.flipped')) { e.preventDefault(); swipe.fly(dir); }
  });
  onTab(go);
  initExtras({
    go,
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
