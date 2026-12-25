// Базовый каталог: собранный GitHub Actions файл data/catalog.json, а без него — демо.
import { DEMO } from './demo-data.js';

export let BASE = DEMO;

export async function loadCatalog() {
  try {
    const res = await fetch('data/catalog.json', { signal: AbortSignal.timeout(12000) });
    const data = res.ok ? await res.json() : null;
    if (data?.items?.length >= 60) BASE = data.items.map(x => ({ ...x, full: true }));
  } catch { /* каталога нет: работаем на демо */ }
}
export const isDemo = () => BASE === DEMO;
