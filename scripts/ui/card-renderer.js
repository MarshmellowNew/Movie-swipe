import { profile, pref } from '../storage/local-storage.js';
import { whyList } from '../recommendation/engine.js';
import { GENRES } from '../api/genres.js';
import { img } from '../api/tmdb-client.js';
import { countryNames } from '../api/countries.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const icon = name => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
export const genreNames = f => (f.genres || []).slice(0, 3).map(g => GENRES[g]).join(', ');

const hue = s => [...String(s ?? '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export const posterStyle = (f, size) => f.poster
  ? `background-image:url('${esc(img(f.poster, size))}')`
  : `background:radial-gradient(120% 80% at 20% 0%,hsl(${hue(f.title)} 22% 36%),transparent 70%),linear-gradient(200deg,hsl(${(hue(f.title) + 50) % 360} 16% 17%),#08080a)`;

const lumas = new Map();
/** Средняя яркость (0..1) нижней части постера, где лежит подпись. null, если картинку не прочитать. */
function lumaOf(path) {
  if (!lumas.has(path)) lumas.set(path, new Promise(done => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 16;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(im, 0, im.naturalHeight * 0.62, im.naturalWidth, im.naturalHeight * 0.38, 0, 0, 16, 16);
        const px = x.getImageData(0, 0, 16, 16).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
        done(sum / 256);
      } catch { done(null); }
    };
    im.onerror = () => done(null);
    im.src = img(path, 'w154');
  }));
  return lumas.get(path);
}

/** Затемняет подпись только на светлой обложке: чем светлее низ постера, тем плотнее подложка. */
export async function adaptShade(card, film) {
  if (!card || !film?.poster) return;
  const luma = await lumaOf(film.poster);
  const shade = luma == null ? 0.4 : Math.min(1, Math.max(0, (luma - 0.35) / 0.4));
  card.style.setProperty('--shade', shade.toFixed(2));
}

export const brand = `<div class="brand"><img src="assets/icons/icon.svg" alt="">MovieSwipe</div>`;
export const thumb = i => `<div class="thumb" style="${posterStyle(i, 'w154')}"></div>`;
export const info = (i, extra) => `<div class="info"><b>${esc(i.title)}</b><span class="muted small-text">${esc([i.year, extra].filter(Boolean).join(' · '))}</span></div>`;

const kind = f => `<svg class="ic" role="img" aria-label="${f.type === 'tv' ? 'Сериал' : 'Фильм'}"><use href="#i-${f.type === 'tv' ? 'tv' : 'film'}"/></svg>`;
const stars = (f, inlineKind) => `<div class="meta">${icon('star')}<b>${f.rating ? f.rating.toFixed(1) : '—'}</b><span>${f.year || ''}</span><span class="country">${esc(countryNames((f.countries || []).slice(0, 1)))}</span>${inlineKind ? `<span class="kind inline">${kind(f)}</span>` : ''}</div>`;

/** Колокольчик «сообщить о выходе»: нажатое состояние берётся из списка ожидания. */
export const bellBtn = (f, cls = 'bell glass') => {
  const on = !!profile.waitlist?.[f.uid];
  // колокольчик нужен только тому, что ещё не вышло (статус «Скоро»), и тому, что уже ждёте
  if (!on && !(f.date && f.date > new Date().toISOString().slice(0, 10))) return '';
  return `<button class="${cls}" data-bell="${esc(f.uid)}" aria-pressed="${on}" aria-label="${on ? 'Убрать из ожидания' : 'Сообщить о выходе'}">${icon('bell')}</button>`;
};

export function cardHTML(f, labels) {
  opened.set(f.uid, f);
  const swap = pref('titles', 'ru') === 'orig' && f.original, main = swap ? f.original : f.title, second = swap ? f.title : f.original;
  const stamps = Object.entries(labels).map(([dir, l]) => `<div class="stamp ${dir} glass" data-dir="${dir}">${icon(l.icon)}${l.text}</div>`).join('');
  return `<article class="card" tabindex="0" aria-label="${esc(f.title)}. Enter — подробности">
    ${stamps}
    <div class="flipper">
      <div class="face front">
        <div class="poster ${f.poster ? '' : 'art'}" style="${posterStyle(f)}">${f.poster ? '' : esc(f.title)}</div>
        <div class="caption glass"><span class="kind badge-kind">${kind(f)}</span>${bellBtn(f)}<h2>${esc(main)}</h2>${second && second !== main ? `<div class="orig">${esc(second)}</div>` : ''}${stars(f)}<div class="meta genres">${esc(genreNames(f))}</div>${f.note || f.why ? `<div class="note">${esc(f.note || f.why)}</div>` : ''}</div>
      </div>
      <div class="face back"><div class="back-bg" style="${posterStyle(f, 'w200')}"></div><div class="back-inner"></div></div>
    </div>
  </article>`;
}

/** Подробности из каталога дополняем свежими с TMDB, но пустые поля старые не затирают. */
/** Цвет оценки: от красного (1) через жёлтый к зелёному (10). */
export const scoreColor = n => `hsl(${Math.round((n - 1) / 9 * 125)} 78% 52%)`;

export const merge = (base, extra) => ({ ...base, ...Object.fromEntries(Object.entries(extra || {}).filter(([, v]) => Array.isArray(v) ? v.length : v)) });

/* ---------- трейлер ---------- */
const keyOf = url => { try { const k = new URL(url).searchParams.get('v'); return /^[\w-]{6,20}$/.test(k) ? k : ''; } catch { return ''; } };
/** Команда плееру YouTube через postMessage (нужен enablejsapi=1). */
const cmd = (frame, func, args = []) => frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');

/** Трейлер сам включается без звука и крутится по кругу. Звук включает кнопка в правом верхнем углу. */
/** Автозапуск: «Авто» отключается на мобильной сети, при экономии трафика и при «уменьшении движения». */
const autoplay = () => {
  const mode = profile.trailer || 'auto';
  if (mode !== 'auto') return mode === 'always';
  const c = navigator.connection;
  return !(matchMedia('(prefers-reduced-motion: reduce)').matches || c?.saveData || c?.type === 'cellular');
};

const trailer = (f, d) => {
  const key = keyOf(d?.trailer);
  if (!key) return '';
  const src = `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&mute=1&loop=1&playlist=${key}&controls=0&playsinline=1&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0&enablejsapi=1`;
  return `<div class="trailer glass" style="${posterStyle(f, 'w200')}">
    ${autoplay()
      ? `<iframe src="${src}" title="Трейлер" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" loading="lazy"></iframe>`
      : `<button class="play-over" data-play data-src="${src}" aria-label="Смотреть трейлер">${icon('play')}</button>`}
    <button class="round small glass sound" data-sound aria-pressed="false" aria-label="Включить звук">${icon('mute')}</button>
  </div>
  <p class="small-text" style="margin-top:8px"><a href="${esc(d.trailer)}" target="_blank" rel="noopener" class="muted">Открыть на YouTube</a></p>`;
};

// автозапуск выключен: трейлер стартует по нажатию, тоже без звука
document.addEventListener('click', e => {
  const b = e.target.closest('[data-play]');
  if (!b) return;
  const frame = document.createElement('iframe');
  Object.assign(frame, { src: b.dataset.src, title: 'Трейлер', allow: 'autoplay; encrypted-media; picture-in-picture', referrerPolicy: 'strict-origin-when-cross-origin' });
  b.parentElement.prepend(frame);
  b.remove();
});

// кнопка звука: по умолчанию звук выключен при каждом открытии
document.addEventListener('click', e => {
  const b = e.target.closest('[data-sound]');
  if (!b) return;
  const on = b.getAttribute('aria-pressed') !== 'true', frame = b.parentElement.querySelector('iframe');
  cmd(frame, on ? 'unMute' : 'mute');
  if (on) cmd(frame, 'setVolume', [100]);
  b.setAttribute('aria-pressed', on);
  b.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
  b.innerHTML = icon(on ? 'sound' : 'mute');
});
// карточка перевернулась обратно: ставим трейлер на паузу, чтобы звук не играл из-под обложки
new MutationObserver(list => {
  for (const m of list) {
    const card = m.target;
    if (!card.classList?.contains('card')) continue;
    const frame = card.querySelector('.trailer iframe');
    if (frame) cmd(frame, card.classList.contains('flipped') ? 'playVideo' : 'pauseVideo');
  }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });

/** Для «лёгкого» первого показа: без трейлера, чтобы он не перезагружался, когда придут полные подробности. */
export const lite = f => ({ ...f, trailer: '' });

const initials = name => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
/** Ряд людей с фото. Нет фото или оно не загрузилось: остаются инициалы. Строки из старого каталога тоже поддерживаются. */
export const people = list => `<ul class="people">${list.map(p => {
  const x = typeof p === 'string' ? { name: p } : p;
  const body = `<span class="ava"><span class="ph">${esc(initials(x.name))}</span>${x.photo ? `<img src="${esc(img(x.photo, 'w185'))}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span><b>${esc(x.name)}</b>${x.role ? `<i>${esc(x.role)}</i>` : ''}`;
  // у человека с id по нажатию открывается список его фильмов
  return `<li>${x.id ? `<button class="pbtn" data-person="${x.id}" data-name="${esc(x.name)}" aria-label="Фильмы: ${esc(x.name)}">${body}</button>` : body}</li>`;
}).join('')}</ul>`;
const crowd = (title, list) => list?.length ? `<h3>${title}</h3>${people(list)}` : '';

/** Фильмы, чьи карточки открывались: нужны, чтобы поделиться картинкой. */
export const opened = new Map();
/** Значки действий вверху подробностей: ждать выхода, поделиться, буду смотреть, смотрел. acts: 'swipe' (на карточке подбора), 'mark' (в панели), 'none'. */
function topActions(f, acts) {
  const cur = profile.items[f.uid]?.action;
  const btn = (attrs, ic, label, on = false) => `<button class="round small glass tact" ${attrs} aria-label="${label}" aria-pressed="${on}">${icon(ic)}</button>`;
  const want = acts === 'swipe' ? 'data-swipe="right"' : `data-act="want" data-uid="${esc(f.uid)}"`;
  const seen = acts === 'swipe' ? 'data-swipe="down"' : `data-act="watched" data-uid="${esc(f.uid)}"`;
  return `<div class="tacts">${bellBtn(f, 'round small glass tact bell-t')}${btn(`data-share-card="${esc(f.uid)}"`, 'share', 'Поделиться карточкой')}${acts === 'none' ? '' : btn(want, 'bookmark', 'Буду смотреть', cur === 'want') + btn(seen, 'eye', 'Смотрел', cur === 'watched')}</div>`;
}

export function backHTML(f, d, error, acts = 'none') {
  opened.set(f.uid, f);
  const block = (title, body) => body ? `<h3>${title}</h3><p>${body}</p>` : '';
  return `<div class="back-top"><button class="btn glass" data-unflip>${icon('back')}Назад</button>${topActions(f, acts)}</div>
    <h2 style="margin-top:16px">${esc(f.title)}</h2>${stars(f, true)}
    <div class="meta">${esc([genreNames(f), d?.length].filter(Boolean).join(' · '))}</div>
    ${trailer(f, d)}
    ${f.uid.startsWith('demo:') ? '' : `<h3>Почему это в подборе</h3><ul class="why">${whyList(f).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`}
    ${block('Страна', esc(countryNames(d?.countries?.length ? d.countries : f.countries)))}
    ${block('Сюжет', esc(d?.overview || f.overview || 'Описания пока нет.'))}
    ${d?.directors?.length ? crowd(f.type === 'tv' ? 'Создатели' : 'Режиссёр', d.directors) : block(f.type === 'tv' ? 'Создатели' : 'Режиссёр', esc(d?.director))}
    ${crowd('В ролях', d?.cast)}
    <h3>Где посмотреть</h3>
    ${d?.providers?.length ? `<p>${d.providers.map(esc).join(', ')}</p><p class="small-text">Данные JustWatch, регион: Россия</p>` : d && !f.uid.startsWith('demo:') && !d.providers?.length ? '<p>В TMDB нет данных по России.</p>' : ''}
    <p style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn glass" href="https://www.kinopoisk.ru/index.php?kp_query=${encodeURIComponent(f.title + ' ' + (f.year || ''))}" target="_blank" rel="noopener">${icon('play')}Найти на Кинопоиске</a></p>
    ${error ? `<p class="small-text" style="margin-top:14px">${esc(error)}</p>` : d ? '' : '<p class="small-text" style="margin-top:14px">Загружаю подробности…</p>'}`;
}
