// Обложки в длинных списках, каруселях и сетках грузятся, только когда подходят к экрану.
const SEL = '.thumb,.ncard,.hp,.poster-mini,.pp';
const io = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    e.target.style.backgroundImage = e.target.dataset.bg;
  }
}, { rootMargin: '350px' });

function prep(el) {
  if (el.dataset.bg !== undefined) return;
  const m = /background-image:\s*(url\([^)]*\))/.exec(el.getAttribute('style') || '');
  if (!m) return;
  el.dataset.bg = m[1];
  el.style.backgroundImage = 'none';
  io.observe(el);
}

function scan(node) {
  if (node.nodeType !== 1) return;
  if (node.matches(SEL)) prep(node);
  node.querySelectorAll?.(SEL).forEach(prep);
}

export function lazyPosters() {
  scan(document.body);
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(scan))).observe(document.body, { childList: true, subtree: true });
}
