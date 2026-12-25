// Разбор ответов TMDB. Общий для приложения и сборщика каталога, без обращения к браузеру.
import { MOVIE_IDS, TV_IDS } from './genres.js';

const genreKeys = (ids, map) => Object.keys(map).filter(k => ids.includes(map[k]));

export function normalize(r, type) {
  const date = r.release_date || r.first_air_date || '';
  return {
    uid: `${type}:${r.id}`, id: r.id, type, title: r.title || r.name, original: (r.original_title || r.original_name) !== (r.title || r.name) ? (r.original_title || r.original_name || '') : '', date, year: Number(date.slice(0, 4)) || 0,
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    genres: genreKeys(r.genre_ids || (r.genres || []).map(g => g.id), type === 'movie' ? MOVIE_IDS : TV_IDS),
    poster: r.poster_path || '', overview: r.overview || '', countries: r.origin_country, lang: r.original_language || '',
  };
}

export const countryCodes = d => d.origin_country?.length ? d.origin_country : (d.production_countries || []).map(c => c.iso_3166_1);

export const peopleOf = (d, type) => [
  ...(type === 'tv' ? d.created_by || [] : (d.credits?.crew || []).filter(p => p.job === 'Director')),
  ...(d.credits?.cast || []).slice(0, 3),
].map(p => ({ id: p.id, name: p.name }));

/** Человек для карточки: имя и путь к фото TMDB (profile_path), если оно есть. */
const face = p => ({ id: p.id, name: p.name, photo: p.profile_path || '' });

export function detailsOf(d, type) {
  const bosses = type === 'tv' ? d.created_by || [] : (d.credits?.crew || []).filter(p => p.job === 'Director');
  const videos = (d.videos?.results || []).filter(v => v.site === 'YouTube' && v.type === 'Trailer');
  const trailer = videos.find(v => v.iso_639_1 === 'ru') || videos[0];
  const ru = d['watch/providers']?.results?.RU;
  return {
    overview: d.overview || '',
    countries: countryCodes(d),
    people: peopleOf(d, type),
    providers: [...new Set(['flatrate', 'free', 'ads', 'rent', 'buy'].flatMap(k => ru?.[k] || []).map(p => p.provider_name))],
    seasons: d.number_of_seasons || 0,
    length: type === 'tv' ? (d.number_of_seasons ? `Сезонов: ${d.number_of_seasons}` : '') : (d.runtime ? `${Math.floor(d.runtime / 60)} ч ${d.runtime % 60} мин` : ''),
    director: bosses.map(p => p.name).join(', '),
    directors: bosses.slice(0, 3).map(face),
    cast: (d.credits?.cast || []).slice(0, 8).map(p => ({ ...face(p), role: (p.character || '').split(' / ')[0].slice(0, 40) })),
    trailer: trailer ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(trailer.key) : '',
  };
}
