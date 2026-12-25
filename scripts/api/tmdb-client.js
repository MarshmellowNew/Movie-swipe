import { MOVIE_IDS, TV_IDS } from './genres.js';
import { normalize, countryCodes, peopleOf, detailsOf } from './normalize.js';
import { getToken, cache, profile } from '../storage/local-storage.js';

const API = 'https://api.themoviedb.org/3';
const SIZES = { save: { w500: 'w342', w342: 'w185', w200: 'w154', w154: 'w92' }, max: { w500: 'w780', w342: 'w500', w200: 'w342' } };
/** Размер картинки зависит от настройки качества: экономия трафика или максимум. */
export const img = (path, size = 'w500') => `https://image.tmdb.org/t/p/${SIZES[profile.prefs?.quality]?.[size] || size}${path}`;

let bustTag = '';
/** Принудительное обновление: на время вызова запросы идут мимо кэшей. */
export const bust = on => { bustTag = on ? String(Date.now()) : ''; };

const inflight = new Map();
function get(path, params = {}, token = getToken()) {
  const k = path + JSON.stringify(params) + token.slice(-6);
  if (!inflight.has(k)) inflight.set(k, fetchJson(path, params, token).finally(() => inflight.delete(k)));
  return inflight.get(k);
}

async function fetchJson(path, params, token) {
  const url = new URL(API + path);
  if (bustTag) params = { ...params, _r: bustTag };
  Object.entries({ language: 'ru-RU', ...params }).forEach(([k, v]) => v !== '' && v != null && url.searchParams.set(k, v));
  const headers = {};
  if (token.startsWith('eyJ')) headers.Authorization = 'Bearer ' + token;
  else url.searchParams.set('api_key', token);
  const key = url.pathname + url.search.replace(/api_key=[^&]*/, '');
  const hit = cache.get(key, 36e5);
  if (hit) return hit;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error(res.status === 401 ? 'Ключ TMDB не подошёл' : 'TMDB ответил ошибкой ' + res.status);
  const data = await res.json();
  cache.set(key, data);
  return data;
}

export const checkToken = token => get('/configuration', {}, token);

/** Одна страница каталога под конкретную ступень лестницы. */
export async function discover(type, step, sort, genres, page) {
  const tv = type === 'tv', map = tv ? TV_IDS : MOVIE_IDS;
  const ids = [...new Set(genres.map(g => map[g]).filter(Boolean))];
  if (genres.length && !ids.length) return { items: [], pages: 0 };
  const date = tv ? 'first_air_date' : 'primary_release_date';
  const today = new Date().toISOString().slice(0, 10);
  const end = `${step.to}-12-31`;
  const out = [...new Set((step.exclude || []).map(g => map[g]).filter(Boolean))];
  const data = await get('/discover/' + type, {
    with_genres: ids.join('|'), without_genres: out.join(','), with_original_language: step.lang || '', page, include_adult: false,
    sort_by: sort === 'rating' ? 'vote_average.desc' : sort === 'date' ? date + '.desc' : 'popularity.desc',
    'vote_count.gte': sort === 'date' ? Math.min(step.votes, 50) : step.votes, 'vote_average.gte': step.min || '',
    [date + '.gte']: `${step.from}-01-01`, [date + '.lte']: end < today ? end : today,
  });
  return { items: data.results.filter(r => r.poster_path).map(r => normalize(r, type)), pages: Math.min(500, data.total_pages || 0) };
}

/** «Похожее на то, что понравилось». */
export async function loadSimilar(film) {
  const data = await get(`/${film.type}/${film.id}/recommendations`);
  return data.results.filter(r => r.poster_path).map(r => normalize(r, film.type));
}

/** Популярное из разных жанров для калибровки. */
export async function loadCalibration() {
  const sources = [['movie', 'popular', 3], ['movie', 'top_rated', 2], ['tv', 'popular', 1], ['tv', 'top_rated', 1]];
  const lists = await Promise.all(sources.flatMap(([type, list, pages]) =>
    Array.from({ length: pages }, (_, i) => get(`/${type}/${list}`, { page: i + 1 }).then(d => d.results.map(r => normalize(r, type))))));
  return lists.flat().filter(x => x.poster);
}

/** Для фильмов страны нет в списках, нужен отдельный лёгкий запрос. */
export const loadCountries = async film => countryCodes(await get(`/${film.type}/${film.id}`));

/** Режиссёры и первые актёры: нужны, чтобы учитывать их во вкусе. */
export const loadPeople = async film => peopleOf(await get(`/${film.type}/${film.id}`, { append_to_response: 'credits' }), film.type);

/** Фильмы конкретного человека (у сериалов TMDB такого поиска не даёт). */
export async function loadByPerson(person) {
  const data = await get('/discover/movie', { with_people: person.id, sort_by: 'popularity.desc', include_adult: false, 'vote_count.gte': 50 });
  return data.results.filter(r => r.poster_path).map(r => ({ ...normalize(r, 'movie'), people: [person] }));
}

/** Новинки: вышло за последние 75 дней, самые обсуждаемые. От вашего вкуса не зависит. Свежие сверху. */
export async function loadFresh(type, pages = 2) {
  const tv = type === 'tv', date = tv ? 'first_air_date' : 'primary_release_date';
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const lists = await Promise.all(Array.from({ length: pages }, (_, i) => get('/discover/' + type, {
    page: i + 1, include_adult: false, sort_by: 'popularity.desc', 'vote_count.gte': tv ? 3 : 5,
    [date + '.gte']: day(75), [date + '.lte']: day(0),
  })));
  const seen = new Set();
  return lists.flatMap(l => l.results).filter(r => r.poster_path && !seen.has(r.id) && seen.add(r.id))
    .map(r => { const x = normalize(r, type); return { ...x, overview: x.overview.slice(0, 300) }; })
    .sort((a, b) => b.date.localeCompare(a.date));
}

const shift = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const span = (tv, lo, hi) => ({ [(tv ? 'first_air_date' : 'primary_release_date') + '.gte']: shift(lo), [(tv ? 'first_air_date' : 'primary_release_date') + '.lte']: shift(hi) });
/** Окна времени для бесконечной ленты: от свежего к старому и от ближайшего к далёкому. */
const PAST = [[-75, 0], [-180, -75], [-365, -180], [-730, -365], [-1460, -730], [-2920, -1460], [-5840, -2920], [-11000, -5840]];
const FUTURE = [[1, 90], [90, 180], [180, 365], [365, 730]];

/**
 * Одна порция бесконечной ленты «Все». cursor = { w: окно, page }. Когда страницы окна кончаются,
 * лента уходит в следующее окно, поэтому она практически не заканчивается.
 */
export async function feedPage(type, future, cursor = { w: 0, page: 1 }) {
  const tv = type === 'tv', wins = future ? FUTURE : PAST;
  let { w, page } = cursor;
  while (w < wins.length) {
    const data = await get('/discover/' + type, {
      page, include_adult: false, sort_by: 'popularity.desc',
      'vote_count.gte': future ? '' : w === 0 ? (tv ? 3 : 5) : (tv ? 20 : 50), ...span(tv, ...wins[w]),
    });
    const items = data.results.filter(r => r.poster_path).map(r => normalize(r, type));
    const last = page >= Math.min(500, data.total_pages || 0);
    const next = last ? { w: w + 1, page: 1 } : { w, page: page + 1 };
    if (items.length || !last) return { items, cursor: next.w < wins.length ? next : null };
    w = next.w; page = 1;
  }
  return { items: [], cursor: null };
}

/** «Скоро»: самое ожидаемое из того, что выйдет в ближайшие полгода. Ближайшие даты сверху. */
export async function loadSoon(type) {
  const tv = type === 'tv';
  const lists = await Promise.all([1, 2].map(page => get('/discover/' + type, { page, include_adult: false, sort_by: 'popularity.desc', ...span(tv, 1, 180) })));
  const seen = new Set();
  return lists.flatMap(l => l.results).filter(r => r.poster_path && !seen.has(r.id) && seen.add(r.id))
    .map(r => { const x = normalize(r, type); return { ...x, overview: x.overview.slice(0, 300) }; })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Фильмы и сериалы человека: самые известные. Ток-шоу и новости, где он «играет себя», отбрасываем. */
export async function loadPersonFilms(id) {
  const d = await get(`/person/${id}/combined_credits`);
  const seen = new Set(), skip = [10767, 10763, 10764];
  return [...(d.cast || []), ...(d.crew || []).filter(c => c.job === 'Director' || c.job === 'Creator')]
    .filter(r => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path && (r.vote_count || 0) >= 20
      && !(r.genre_ids || []).some(g => skip.includes(g)) && !seen.has(r.media_type + r.id) && seen.add(r.media_type + r.id))
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 40)
    .map(r => { const x = normalize(r, r.media_type); return { ...x, overview: x.overview.slice(0, 300) }; });
}

export async function loadDetails(film) {
  return detailsOf(await get(`/${film.type}/${film.id}`, { append_to_response: 'credits,videos,watch/providers', include_video_language: 'ru,en,null' }), film.type);
}

export const loadSeasons = async film => (await get(`/tv/${film.id}`)).number_of_seasons || 0;

export async function search(query) {
  const data = await get('/search/multi', { query, include_adult: false });
  return data.results.filter(r => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path).map(r => normalize(r, r.media_type));
}

/** Актёры и другие люди кино по имени: фото, чем известны. */
export async function searchPeople(query) {
  const data = await get('/search/person', { query, include_adult: false });
  return data.results.filter(r => r.profile_path).slice(0, 4)
    .map(r => ({ id: r.id, name: r.name, photo: r.profile_path, known: (r.known_for || []).map(k => k.title || k.name).filter(Boolean).slice(0, 2).join(', ') }));
}

/** Постер на языке оригинала: по списку картинок TMDB. Результат хранится на устройстве. */
const COVERS = 'movieswipe:covers';
const covers = () => { try { return JSON.parse(localStorage.getItem(COVERS)) || {}; } catch { return {}; } };
export async function originalPoster(film) {
  const store = covers();
  if (film.uid in store) return store[film.uid];
  const lang = film.lang || (await get(`/${film.type}/${film.id}`)).original_language;
  const data = await get(`/${film.type}/${film.id}/images`, { language: '', include_image_language: `${lang},null` });
  const list = (data.posters || []).filter(p => p.iso_639_1 === lang).sort((a, b) => b.vote_average - a.vote_average);
  const path = (list[0] || {}).file_path || '';
  try { store[film.uid] = path; const keys = Object.keys(store); if (keys.length > 400) delete store[keys[0]]; localStorage.setItem(COVERS, JSON.stringify(store)); } catch { /* хранилище полно */ }
  return path;
}
