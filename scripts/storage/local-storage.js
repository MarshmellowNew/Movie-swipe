const KEY = 'movieswipe:v1';
const empty = () => ({ done: false, calibrated: 0, items: {}, cursors: {}, newsSince: '', filters: { type: 'all', sort: 'random', genres: [], from: 1970, to: new Date().getFullYear(), min: 0 } });

const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
const write = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch { /* переполнено или приватный режим */ } };

const saved = read(globalThis.localStorage, KEY);
export const profile = saved ? { ...empty(), ...saved, filters: { ...empty().filters, ...saved.filters } } : empty();
export const save = () => write(localStorage, KEY, profile);
export const resetProfile = () => { Object.assign(profile, empty()); save(); };

export const getToken = () => read(localStorage, 'movieswipe:token') || '';
export const setToken = t => write(localStorage, 'movieswipe:token', t);

/** action: want | skip | watched | pass (пропущено) */
export function mark(film, action) {
  const { uid, type, id, title, year, rating, genres, poster, countries, people, length } = film;
  const old = profile.items[uid] || {};
  const keep = action === 'watched' ? { fav: old.fav, bad: old.bad } : { seasons: old.seasons };
  profile.items[uid] = { uid, type, id, title, year, rating, genres, poster, countries, people, length, action, at: Date.now(), ...keep };
  save();
}
export const forget = uid => { delete profile.items[uid]; save(); };
export const listBy = (...actions) => Object.values(profile.items)
  .filter(i => !actions.length || actions.includes(i.action))
  .sort((a, b) => b.at - a.at);

/** Новинки лежат на устройстве, чтобы вкладка открывалась мгновенно; обновляются сами, когда данные устарели. */
export const freshStore = { get: () => read(localStorage, 'movieswipe:fresh'), set: v => write(localStorage, 'movieswipe:fresh', v) };

export const cache = {
  get(key, ttl) { const v = read(sessionStorage, 'ms:' + key); return v && Date.now() - v.at < ttl ? v.data : null; },
  set(key, data) { write(sessionStorage, 'ms:' + key, { at: Date.now(), data }); },
};

const PASS_PAUSE = 3 * 864e5;
/** Пропущенное не теряется: из калибровки вернётся в подбор сразу, из подбора — через три дня. */
export function isHidden(uid) {
  const it = profile.items[uid];
  return !!it && !(it.action === 'pass' && (it.cal || Date.now() - it.at > PASS_PAUSE));
}

/** Всё, что приходит из файла или ссылки, проверяется: чужие данные не должны попасть в разметку как есть. */
export function cleanItem(x) {
  if (!x || !/^(movie|tv|demo):\d{1,10}$/.test(x.uid) || typeof x.title !== 'string') return null;
  const strings = list => Array.isArray(list) ? list.filter(v => typeof v === 'string' && /^[\w-]{1,20}$/.test(v)) : [];
  return {
    uid: x.uid, id: Number(x.uid.split(':')[1]), type: x.type === 'tv' ? 'tv' : 'movie', title: x.title.slice(0, 200),
    year: Number(x.year) || 0, rating: Number(x.rating) || 0, genres: strings(x.genres), countries: strings(x.countries),
    poster: /^\/[\w.-]{1,80}$/.test(x.poster) ? x.poster : '',
    people: Array.isArray(x.people) ? x.people.filter(p => typeof p?.name === 'string').slice(0, 8).map(p => ({ id: Number(p.id) || undefined, name: p.name.slice(0, 80) })) : [],
    length: typeof x.length === 'string' ? x.length.slice(0, 30) : '',
    action: ['want', 'skip', 'watched', 'pass', 'like'].includes(x.action) ? x.action : 'want',
    at: Number(x.at) || Date.now(), fav: x.fav === true, bad: x.bad === true, seasons: Number(x.seasons) || 0,
  };
}

export function restore(data) {
  const list = Object.values(data?.items || {}).map(cleanItem).filter(Boolean);
  if (!list.length) throw new Error('В файле нет отметок');
  for (const item of list) profile.items[item.uid] = item;
  profile.done = true;
  profile.calibrated = Math.max(profile.calibrated, Number(data.calibrated) || 0);
  save();
  return list.length;
}
