const KEY = 'movieswipe:v1';
const empty = () => ({ done: false, calibrated: 0, items: {}, cursors: {}, newsSince: '', prefs: {}, tasteSince: 0, filters: { type: 'all', sort: 'random', genres: [], exclude: [], lang: '', mood: '', from: 1970, to: new Date().getFullYear(), min: 0 } });

const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
const write = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch { /* переполнено или приватный режим */ } };

const saved = read(globalThis.localStorage, KEY);
export const profile = saved ? { ...empty(), ...saved, filters: { ...empty().filters, ...saved.filters }, prefs: { ...saved.prefs } } : empty();
/** Личные настройки: cover (ru|orig), titles (ru|orig), quality (save|max), density (full|compact|min), novelty 0..100, freeze, hideWant, notify. */
export const pref = (k, d) => profile.prefs?.[k] ?? d;
export const save = () => write(localStorage, KEY, profile);
export const resetProfile = () => { Object.assign(profile, empty()); save(); };

export const getToken = () => read(localStorage, 'movieswipe:token') || '';
export const setToken = t => write(localStorage, 'movieswipe:token', t);

/** action: want | skip | watched | pass (пропущено) */
export function mark(film, action) {
  const { uid, type, id, title, original, year, rating, genres, poster, countries, people, length, date, lang } = film;
  const old = profile.items[uid] || {};
  const keep = action === 'watched' ? { fav: old.fav, bad: old.bad, score: old.score } : { seasons: old.seasons };
  profile.items[uid] = { uid, type, id, title, original, year, rating, genres, poster, countries, people, length, date, lang, action, at: Date.now(), nolearn: profile.prefs?.freeze || undefined, ...keep };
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

const PASS_PAUSE = 3 * 864e5, SKIP_RETURN = 180 * 864e5, REWATCH = 365 * 864e5;
/**
 * Что не показывать в свайпах. Пропущенное из калибровки возвращается сразу, из подбора через три дня.
 * Отклонённое возвращается через полгода (вкус меняется), любимое или высоко оценённое через год («пересмотреть?»).
 */
export function isHidden(uid) {
  const it = profile.items[uid];
  if (!it) return false;
  const age = Date.now() - (it.at || 0);
  if (it.action === 'pass') return !(it.cal || age > PASS_PAUSE);
  if (it.action === 'skip') return age < SKIP_RETURN;
  if (it.action === 'watched') return !((it.fav || it.score >= 8) && age > REWATCH);
  return true;
}
/** Подпись для карточки, которая вернулась: почему она снова здесь. */
export function revisitNote(uid) {
  const it = profile.items[uid];
  if (it?.action === 'skip') return 'Раньше вы это отклоняли. Вдруг передумали?';
  if (it?.action === 'watched') return 'Смотрели давно и понравилось. Пересмотреть?';
  return '';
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
    at: Number(x.at) || Date.now(), fav: x.fav === true, bad: x.bad === true, score: Number.isInteger(x.score) && x.score >= 1 && x.score <= 10 ? x.score : 0, original: typeof x.original === 'string' ? x.original.slice(0, 200) : '', seasons: Number(x.seasons) || 0,
    nolearn: x.nolearn === true || undefined, date: /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? x.date : '', lang: /^[a-z]{2,3}$/.test(x.lang) ? x.lang : '',
  };
}

export function restore(data) {
  const list = Object.values(data?.items || {}).map(cleanItem).filter(Boolean);
  const waits = Object.values(data?.waitlist || {}).map(cleanItem).filter(Boolean);
  for (const w of waits) { profile.waitlist = profile.waitlist || {}; if (!profile.items[w.uid]) profile.waitlist[w.uid] = { ...w, since: w.at }; }
  if (!list.length && !waits.length) throw new Error('В файле нет отметок');
  for (const item of list) profile.items[item.uid] = item;
  profile.done = true;
  profile.calibrated = Math.max(profile.calibrated, Number(data.calibrated) || 0);
  save();
  return list.length;
}
