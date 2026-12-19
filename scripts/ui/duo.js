// Вечер вдвоём: оба проходят калибровку, подбор строится по двум вкусам, затем голосование.
// Вкусы вдвоём живут только в памяти и не меняют профиль владельца телефона.
import { GENRES } from '../api/genres.js';
import { BASE } from '../api/catalog.js';
import * as tmdb from '../api/tmdb-client.js';
import { attachSwipe } from '../swipe/swipe-engine.js';
import { genreAffinity, peopleAffinity, matches, mixGenres, shuffle } from '../recommendation/engine.js';
import { profile, getToken } from '../storage/local-storage.js';
import { cardHTML, backHTML, posterStyle, genreNames, esc, icon, thumb, info, merge, adaptShade, lite } from './card-renderer.js';
import { app, screen, toast } from './screen-manager.js';

const ROUND = 10, FAVOURITES = 5;
const CARDS = {
  calibrate: { left: { text: 'Не интересно', icon: 'x' }, up: { text: 'Пропустить', icon: 'up' }, right: { text: 'Уже смотрел', icon: 'eye' } },
  vote: { left: { text: 'Нет', icon: 'x' }, right: { text: 'Да', icon: 'heart' } },
};
const WHO = ['Первый игрок', 'Второй игрок'];

let ctx, state = null;

const header = title => `<header><h2>${title}</h2><button class="round small glass" data-x="back" aria-label="Назад">${icon('back')}</button></header>`;
const message = (title, text, buttons) => {
  ctx.setSwipe(null);
  screen(`${header('Вечер вдвоём')}<div class="center"><h2>${title}</h2><p class="muted">${text}</p>${buttons}</div>`);
};
const button = (action, text, primary = true, value = '') => `<button class="btn ${primary ? 'primary' : 'glass'}" data-x="${action}" data-v="${value}">${text}</button>`;

function start() {
  if (state && state.stage !== 'done') {
    return message('Продолжить?', 'Вы остановились на середине.', button('duoResume', 'Продолжить') + button('duoReset', 'Начать заново', false));
  }
  state = null;
  message('Сначала вкусы', 'Каждый по очереди оценит одни и те же фильмы. Потом подберём то, что подойдёт обоим.',
    button('duoBegin', 'Быстро: по 20 карточек', true, 20) + button('duoBegin', 'Точнее: по 50 карточек', false, 50));
}

async function begin(size) {
  state = { stage: 'loading' };
  message('Готовлю карточки', 'Секунду…', '');
  let pool = BASE;
  if (getToken() && pool.length < 200) {
    try { pool = await tmdb.loadCalibration(); }
    catch { toast('TMDB недоступен. Беру каталог приложения'); }
  }
  if (!app.querySelector('[data-x=back]')) return; // пока грузили, пользователь ушёл
  const unique = shuffle(pool.filter((f, i) => pool.findIndex(x => x.uid === f.uid) === i));
  state = {
    stage: 'calibrate', player: 0, index: 0, source: pool, shown: new Set(),
    cards: mixGenres(unique, Number(size)), marks: [new Map(), new Map()], yes: [new Set(), new Set()],
  };
  intro();
}

function intro() {
  const { stage, player, cards } = state;
  const text = stage === 'calibrate'
    ? `${cards.length} карточек. Вправо — уже смотрел, влево — не интересно, вверх — пропустить.`
    : `${cards.length} фильмов под ваш общий вкус. Вправо — да, влево — нет. Ответы не показывайте.`;
  message(player ? 'Передайте телефон' : WHO[0], `${player ? WHO[1] + '. ' : ''}${text}`, button('duoCard', 'Начать'));
}

function card() {
  const { stage, cards, index, player } = state;
  const film = cards[index];
  if (!film) return finishTurn();
  const labels = CARDS[stage];
  const action = dir => `<div class="act"><button class="round ${dir === 'right' ? 'primary' : 'glass'}" data-swipe="${dir}" aria-label="${labels[dir].text}">${icon(labels[dir].icon)}</button><span>${labels[dir].text}</span></div>`;
  screen(`${header(`Игрок ${player + 1} · ${index + 1} из ${cards.length}`)}
    <div class="stage" id="stage">${cardHTML(film, labels)}</div>
    <div class="actions no-tabs">${Object.keys(labels).map(action).join('')}
      <div class="act undo"><button class="round small glass" data-x="duoUndo" aria-label="Отменить">${icon('undo')}</button></div></div>`);
  const el = app.querySelector('.card');
  adaptShade(el, film);
  el.addEventListener('click', e => { if (e.target.closest('[data-unflip]')) el.classList.remove('flipped'); });
  ctx.setSwipe(attachSwipe(el, {
    onTap: async () => {
      const demo = film.uid.startsWith('demo:'), full = film.full || demo ? film : { overview: film.overview };
      if (!el.classList.toggle('flipped')) return;
      const inner = el.querySelector('.back-inner');
      inner.innerHTML = backHTML(film, demo || !getToken() ? full : lite(full));
      if (demo || !getToken() || inner.dataset.ready) return;
      try { inner.innerHTML = backHTML(film, merge(full, await tmdb.loadDetails(film))); inner.dataset.ready = 1; } catch { inner.innerHTML = backHTML(film, full); }
    },
    onSwipe: dir => {
      if (!el.isConnected || !labels[dir]) return;
      if (stage === 'calibrate') {
        const act = { left: 'skip', up: 'pass', right: 'watched' }[dir];
        state.marks[player].set(film.uid, { ...film, action: act, at: Date.now() });
      } else state.yes[player][dir === 'right' ? 'add' : 'delete'](film.uid);
      state.index++; card();
    },
  }));
}

function undo() {
  if (!state.index) return toast('Отменять нечего');
  state.index--;
  const { uid } = state.cards[state.index];
  if (state.stage === 'calibrate') state.marks[state.player].delete(uid);
  else state.yes[state.player].delete(uid);
  card();
}

function finishTurn() {
  if (state.stage === 'calibrate') return favourites();
  if (state.player === 0) { state.player = 1; state.index = 0; return intro(); }
  results();
}

const watched = () => [...state.marks[state.player].values()].filter(x => x.action === 'watched');

function favourites() {
  ctx.setSwipe(null);
  state.stage = 'favourites';
  const items = watched();
  if (!items.length) return afterFavourites();
  screen(`${header(`Игрок ${state.player + 1}: что понравилось?`)}<div class="scroll"><p class="muted">Выберите до ${FAVOURITES}.</p>
    <div class="grid">${items.map(i => `<button class="pick" data-x="duoFav" data-v="${i.uid}" aria-pressed="${!!i.fav}">
      <span class="poster-mini" style="${posterStyle(i, 'w342')}">${icon('heart')}</span><span>${esc(i.title)}</span></button>`).join('')}</div></div>
    <div class="dock">${button('duoNext', 'Дальше')}</div>`);
}

function favourite(uid) {
  const item = state.marks[state.player].get(uid);
  if (!item.fav && watched().filter(x => x.fav).length >= FAVOURITES) return toast(`Не больше ${FAVOURITES}`);
  item.fav = !item.fav;
  app.querySelector(`[data-v="${uid}"]`).setAttribute('aria-pressed', item.fav);
}

function afterFavourites() {
  state.index = 0;
  if (state.player === 0) { state.player = 1; state.stage = 'calibrate'; return intro(); }
  joint();
}

/** Вкус игрока: оценка любого фильма по его жанрам и людям. */
function tasteOf(player) {
  const items = [...state.marks[player].values()];
  const genres = genreAffinity(items), people = peopleAffinity(items);
  return {
    genres,
    score: film => film.genres.reduce((s, g) => s + (genres[g] || 0), 0) / Math.max(1, film.genres.length)
      + Math.max(-0.5, Math.min(0.5, (film.people || []).reduce((s, p) => s + (people.get(p.name)?.score || 0), 0) / 16)),
  };
}

async function joint() {
  message('Ищу общее', 'Секунду…', '');
  const current = state, [a, b] = [tasteOf(0), tasteOf(1)];
  const shared = Object.keys(GENRES).map(g => [g, Math.min(a.genres[g] || 0, b.genres[g] || 0)]).filter(([, v]) => v > 0)
    .sort((x, y) => y[1] - x[1]).slice(0, 3).map(([g]) => g);
  const filters = profile.filters;
  // не предлагаем то, что кто-то из двоих уже видел или уже показывали
  const seen = uid => current.shown.has(uid) || current.marks.some(m => m.has(uid)) || profile.items[uid]?.action === 'watched';
  let pool = [...BASE, ...current.source].filter((f, i, all) => !seen(f.uid) && all.findIndex(x => x.uid === f.uid) === i);
  if (getToken() && BASE.length < 200) {
    const types = filters.type === 'all' ? ['movie', 'tv'] : [filters.type];
    try {
      const found = await Promise.all(types.map(t => tmdb.discover(t, { from: 1980, to: new Date().getFullYear(), min: 6.5, votes: 300 }, 'random', shared, 1 + Math.floor(Math.random() * 4))));
      pool = [...found.flatMap(r => r.items).filter(f => !seen(f.uid)), ...pool];
    } catch { /* остаётся то, что уже загружено */ }
  }
  if (state !== current || !app.querySelector('[data-x=back]')) return;
  const fitting = pool.filter(f => matches(f, filters));
  if (fitting.length >= ROUND) pool = fitting;
  else if (filters.type !== 'all') pool = pool.filter(f => f.type === filters.type);
  // главное, чтобы не было против ни одному: больший вес у меньшей из двух оценок
  const scored = pool.map(f => {
    const x = a.score(f), y = b.score(f);
    return [Math.min(x, y) * 1.5 + (x + y) / 4 + f.rating / 20 + Math.random() * 0.15, f];
  }).sort((x, y) => y[0] - x[0]);
  // подпись на карточке: чем фильм подходит обоим
  const why = f => {
    const g = shared.find(k => f.genres.includes(k));
    if (g) return `Нравится вам обоим: ${GENRES[g]}`;
    return a.score(f) > 0 && b.score(f) > 0 ? 'Подходит обоим по вкусу' : 'Компромисс';
  };
  const cards = scored.slice(0, ROUND).map(([, f]) => ({ ...f, why: why(f) }));
  cards.forEach(f => current.shown.add(f.uid));
  if (!cards.length) { current.stage = 'done'; return message('Фильмы закончились', 'Начните заново с другими фильтрами.', button('duoReset', 'Начать заново')); }
  Object.assign(current, { stage: 'vote', player: 0, index: 0, cards, shared, yes: [new Set(), new Set()] });
  message('Готово', shared.length ? `Вам обоим ближе: ${shared.map(g => GENRES[g]).join(', ')}.` : 'Общих жанров пока не видно, ищем компромисс.', button('duoIntro', 'Выбрать фильм'));
}

function results() {
  ctx.setSwipe(null);
  const found = state.cards.filter(f => state.yes[0].has(f.uid) && state.yes[1].has(f.uid));
  state.stage = 'results';
  ctx.setIdeas(found);
  screen(`${header(found.length ? 'Совпадения' : 'Без совпадений')}<div class="scroll">
    ${found.map((f, i) => `<div class="item glass">${thumb(f)}${info(f, f.why || genreNames(f))}<button data-x="idea" data-v="${i}" aria-label="Подробнее">${icon('play')}</button></div>`).join('') || '<p class="muted">В этот раз не сошлись.</p>'}
    <p style="margin-top:16px;display:grid;gap:10px">${button('duoMore', `Ещё ${ROUND} фильмов`, !found.length)}${button('duoReset', 'Начать заново', false)}</p></div>`);
}

function resume() {
  const { stage } = state;
  if (stage === 'loading') { state = null; return start(); }
  if (stage === 'favourites') return favourites();
  if (stage === 'results') return results();
  card();
}

export function duoActions(context) {
  ctx = context;
  return {
    duo: start, duoBegin: begin, duoCard: card, duoUndo: undo, duoFav: favourite, duoNext: afterFavourites,
    duoIntro: intro, duoMore: joint, duoResume: resume, duoReset: () => { state = null; start(); },
  };
}
