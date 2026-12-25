import { profile } from '../storage/local-storage.js';
import { icon } from './card-renderer.js';

export const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
const TABS = [['deck', 'cards', 'Подбор'], ['fresh', 'sparkle', 'Новинки'], ['list', 'bookmark', 'К просмотру'], ['history', 'clock', 'История'], ['settings', 'sliders', 'Настройки']];

export function screen(html, active) {
  app.innerHTML = html;
  app.classList.remove('screen-in'); void app.offsetWidth; app.classList.add('screen-in');
  tabs.hidden = !active;
  if (active) tabs.innerHTML = TABS.map(([id, ic, t]) => `<button data-tab="${id}" class="${id === 'fresh' && profile.freshNew ? 'has-new' : ''}" ${id === active ? 'aria-current="page"' : ''}>${icon(ic)}<span>${t}</span></button>`).join('');
}
export const onTab = fn => tabs.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) fn(b.dataset.tab); });

let timer;
export function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.add('on');
  clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), 2400);
}
