// Кнопка «Назад» (Android, браузер) и Esc закрывают один слой приложения, а не уходят со страницы.
const find = selector => document.querySelector(selector);

/** Верхний открытый слой: возвращает действие, которое его закрывает, или null. */
function closer() {
  const sheet = find('.sheet');
  if (sheet) return () => sheet.remove();
  const flipped = find('.card.flipped');
  if (flipped) return () => flipped.classList.remove('flipped');
  const button = find('#app [data-x=back], #app [data-do=home]');
  if (button) return () => button.click();
  const current = find('#tabs:not([hidden]) [aria-current=page]');
  if (current && current.dataset.tab !== 'deck') return () => find('#tabs [data-tab=deck]').click();
  return null;
}

export function initBack() {
  let armed = false, unwinding = false;
  // пока есть что закрывать, в истории браузера лежит одна лишняя запись
  const sync = () => {
    if (unwinding) return;
    const needed = !!closer();
    if (needed && !armed) { window.history.pushState({ movieswipe: true }, ''); armed = true; }
    else if (!needed && armed) { unwinding = true; window.history.back(); }
  };
  addEventListener('popstate', () => {
    armed = false;
    if (unwinding) unwinding = false;
    else closer()?.();
    sync();
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') closer()?.(); });
  new MutationObserver(sync).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
}
