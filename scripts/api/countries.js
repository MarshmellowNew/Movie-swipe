const SHORT = { US: 'США', SU: 'СССР', KR: 'Южная Корея', HK: 'Гонконг' };
const names = new Intl.DisplayNames(['ru'], { type: 'region' });

/** ['US', 'GB'] → «США, Великобритания» */
export const countryNames = (codes = []) => codes.slice(0, 2).map(c => {
  try { return SHORT[c] || names.of(c); } catch { return c; }
}).join(', ');
