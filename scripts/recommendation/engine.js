import { profile } from '../storage/local-storage.js';
import { GENRES } from '../api/genres.js';

/** Честное перемешивание (Fisher–Yates). sort(() => Math.random() - .5) даёт перекос: часть карточек всплывает чаще. */
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const WEIGHT = { want: 3, like: 2, skip: -1.5, watched: 1 };
const FAVOURITE = 4;

/** Вес одной отметки: оценка после просмотра важнее самого просмотра. */
const SCORE_WEIGHT = [0, -1.5, -1.5, -1.25, -0.75, 0, 1, 2, 3, 4, 4.5];
const weightOf = it => {
  if (it.nolearn) return 0;
  const s = it.score ? SCORE_WEIGHT[it.score] : null;
  if (it.fav) return Math.max(FAVOURITE, s ?? 0);
  return s ?? (it.bad ? -1.5 : WEIGHT[it.action] || 0);
};
/** Старые отметки постепенно слабеют: за полгода вдвое, но не ниже четверти. */
export const freshness = it => Math.max(0.25, 0.5 ** ((Date.now() - (it.at || Date.now())) / (180 * 864e5)));

/** Оценка жанра от -1.5 до 3. Сглаживание: пара случайных свайпов не делает жанр «любимым». */
/** Что учитывается во вкусе: после «сбросить вкус» старые отметки в расчёт не идут, а история остаётся. */
const learnable = () => Object.values(profile.items).filter(i => (i.at || 0) >= (profile.tasteSince || 0));
export function genreAffinity(items = learnable()) {
  const sum = {}, count = {};
  for (const it of items) if (it.action !== 'pass') for (const g of it.genres || []) {
    const age = freshness(it);
    sum[g] = (sum[g] || 0) + weightOf(it) * age;
    count[g] = (count[g] || 0) + age;
  }
  return Object.fromEntries(Object.keys(sum).map(g => [g, sum[g] / (count[g] + 4)]));
}

export function topGenres(n = 3) {
  return Object.entries(genreAffinity()).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([g]) => g);
}

/** Режиссёры и актёры из отложенного, любимого и просмотренного. */
export function peopleAffinity(items = learnable()) {
  const map = new Map();
  for (const it of items) {
    const w = it.action === 'pass' ? 0 : weightOf(it) * freshness(it);
    if (w) for (const p of it.people || []) {
      const cur = map.get(p.name) || { ...p, score: 0 };
      cur.score += w; map.set(p.name, cur);
    }
  }
  return map;
}
// такой балл даёт «отложил» или «любимое»; одного «смотрел» для этого мало
const LIKED = 2.5;
export const topPeople = () => [...peopleAffinity().values()].filter(p => p.score >= LIKED).sort((a, b) => b.score - a.score);

/** Все причины, по которым карточка в ленте: для оборота карточки. */
export function whyList(film) {
  const out = [], aff = genreAffinity(), people = peopleAffinity();
  const g = (film.genres || []).filter(k => aff[k] > 0.1).sort((a, b) => aff[b] - aff[a]).slice(0, 2);
  if (g.length) out.push('Вам подходят жанры: ' + g.map(k => GENRES[k]).join(', '));
  const p = (film.people || []).map(x => people.get(x.name)).filter(x => x?.score >= LIKED).slice(0, 2);
  if (p.length) out.push('Вам нравится: ' + p.map(x => x.name).join(', '));
  const m = profile.filters.mood;
  if (m && MOODS[m] && film.genres?.some(k => MOODS[m][1].includes(k))) out.push('Подходит под настроение «' + MOODS[m][0] + '»');
  if (film.rating >= 7.5) out.push('Высокий рейтинг: ' + film.rating.toFixed(1));
  if (new Date().getFullYear() - film.year <= 2 && film.year) out.push('Свежий выход');
  if (film.why) out.push(film.why);
  if (!out.length) out.push('Просто популярное и подходящее под ваши фильтры');
  return [...new Set(out)];
}

/** Подпись «почему это здесь». */
export function reason(film, people = peopleAffinity()) {
  const best = (film.people || []).map(p => people.get(p.name)).filter(p => p?.score >= LIKED).sort((a, b) => b.score - a.score)[0];
  return best ? `Вам нравится: ${best.name}` : '';
}

/** Настроение: временно сдвигает подбор к жанрам, не меняя профиль вкуса. */
export const MOODS = {
  light: ['Лёгкое', ['comedy', 'animation', 'family', 'romance']],
  mind: ['Мозголомное', ['mystery', 'scifi', 'thriller', 'crime']],
  family: ['Семейное', ['family', 'animation', 'adventure']],
  dark: ['Мрачное', ['horror', 'thriller', 'crime', 'war']],
};
/** Фильтры с учётом настроения: свои жанры важнее настроения. */
export function activeFilters(f = profile.filters) {
  return f.mood && MOODS[f.mood] && !f.genres.length ? { ...f, genres: [...MOODS[f.mood][1]] } : f;
}

export function matches(film, f) {
  if (f.exclude?.length && film.genres.some(g => f.exclude.includes(g))) return false;
  if (f.lang && film.lang && film.lang !== f.lang) return false;
  if (f.type !== 'all' && film.type !== f.type) return false;
  if (film.year && (film.year < f.from || film.year > f.to)) return false;
  if (film.rating < f.min) return false;
  if (f.genres.length && !film.genres.some(g => f.genres.includes(g))) return false;
  return true;
}

const RELATED = {
  action: ['adventure', 'thriller'], adventure: ['action', 'fantasy'], animation: ['family'], comedy: ['family', 'romance'],
  crime: ['thriller', 'mystery'], documentary: ['history'], drama: ['history', 'romance'], family: ['animation', 'comedy'],
  fantasy: ['adventure', 'scifi'], history: ['war', 'drama'], horror: ['thriller', 'mystery'], music: ['drama', 'romance'],
  mystery: ['thriller', 'crime'], romance: ['drama', 'comedy'], scifi: ['fantasy', 'adventure'], thriller: ['crime', 'mystery'],
  war: ['history', 'action'], western: ['action', 'adventure'],
};

/**
 * Лестница поиска: сначала точно по фильтрам, затем понемногу шире.
 * Тип (фильмы или сериалы) не меняется никогда.
 */
export function ladder(f) {
  const now = new Date().getFullYear();
  const steps = [{ type: f.type, exclude: [...(f.exclude || [])], lang: f.lang || '', genres: [...f.genres], from: Math.min(f.from, f.to), to: Math.max(f.from, f.to), min: f.min, votes: 300 }];
  const widen = patch => {
    const prev = steps[steps.length - 1], next = { ...prev, ...patch(prev) };
    if (JSON.stringify(next) !== JSON.stringify(prev)) steps.push(next);
  };
  const years = n => s => ({ from: Math.max(1900, s.from - n), to: Math.min(now, s.to + n) });
  widen(() => ({ votes: 50 }));
  widen(s => ({ min: Math.max(0, s.min - 0.5) }));
  widen(years(5));
  widen(s => ({ min: Math.max(0, s.min - 0.5) }));
  widen(years(15));
  widen(s => ({ genres: s.genres.length ? [...new Set(s.genres.flatMap(g => [g, ...RELATED[g]]))] : [] }));
  widen(() => ({ from: 1900, to: now }));
  widen(() => ({ min: 0 }));
  widen(() => ({ genres: [] }));
  widen(() => ({ votes: 0 }));
  return steps;
}

/** Честная пометка на карточке, если она не вписывается в фильтры. */
export function mismatch(film, f) {
  const notes = [];
  if (f.genres.length && !film.genres.some(g => f.genres.includes(g))) notes.push('другой жанр');
  if (film.year && (film.year < Math.min(f.from, f.to) || film.year > Math.max(f.from, f.to))) notes.push('другие годы');
  if (film.rating < f.min) notes.push('рейтинг ниже');
  return notes.length ? 'Шире фильтров: ' + notes.join(', ') : '';
}

export function rank(films, f = profile.filters) {
  const list = [...films];
  if (f.sort === 'rating') return list.sort((a, b) => b.rating - a.rating);
  if (f.sort === 'date') return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const aff = genreAffinity(), people = peopleAffinity(), year = new Date().getFullYear();
  const score = x => {
    const taste = x.genres.reduce((s, g) => s + (aff[g] || 0), 0) / Math.max(1, x.genres.length);
    const fresh = year - x.year <= 2 ? 0.35 : 0;
    const known = (x.people || []).reduce((s, p) => s + (people.get(p.name)?.score || 0), 0);
    // люди, которых вы отклоняли, тянут вниз сильнее, чем любимые поднимают вверх
    const crowd = known < 0 ? Math.max(-1.2, known / 4) : Math.min(1, known / 8);
    return crowd + taste + x.rating / 10 + fresh + Math.random() * (0.2 + (profile.prefs?.novelty ?? 30) / 100 * 1.6);
  };
  return list.map(x => [score(x), x]).sort((a, b) => b[0] - a[0]).map(p => p[1]);
}

/** Набирает n фильмов, чередуя жанры, чтобы в калибровке было разнообразие. */
export function mixGenres(pool, n) {
  const rest = [...pool], used = new Set(), out = [];
  while (rest.length && out.length < n) {
    let i = rest.findIndex(f => !used.has(f.genres[0]));
    if (i < 0) { used.clear(); i = 0; }
    used.add(rest[i].genres[0]); out.push(...rest.splice(i, 1));
  }
  return out;
}

/**
 * Лента не должна замыкаться на одном жанре: не больше `run` карточек подряд с одним главным жанром.
 * Порядок остаётся как в рейтинге, лишнее просто отодвигается дальше.
 */
export function diversify(list, run = 3) {
  const rest = [...list], out = [];
  while (rest.length) {
    const tail = out.slice(-run), g = tail.length === run && tail.every(x => x.genres[0] === tail[0].genres[0]) ? tail[0].genres[0] : null;
    let i = g ? rest.findIndex(x => x.genres[0] !== g) : 0;
    if (i < 0) i = 0;
    out.push(...rest.splice(i, 1));
  }
  return out;
}
