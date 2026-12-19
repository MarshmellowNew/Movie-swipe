// Свайпы мышью и пальцем через Pointer Events, без библиотек.
const X = 100, Y = 110;

export function attachSwipe(card, { onSwipe, onTap }) {
  let start = null, dx = 0, dy = 0, done = false;
  const stamps = card.querySelectorAll('.stamp');
  const paint = () => stamps.forEach(s => {
    const d = s.dataset.dir;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const v = d === 'right' ? dx / X : d === 'left' ? -dx / X : vertical ? (d === 'down' ? dy : -dy) / Y : 0;
    s.style.opacity = Math.max(0, Math.min(1, v));
  });
  const reset = () => {
    card.style.transition = 'transform .35s cubic-bezier(.2,.9,.3,1.2)';
    card.style.transform = '';
    dx = dy = 0; paint();
  };
  function fly(dir) {
    if (done) return;
    if (!card.querySelector(`.stamp.${dir}`)) return reset();
    done = true;
    const x = dir === 'right' ? innerWidth : dir === 'left' ? -innerWidth : 0;
    const y = dir === 'down' ? innerHeight : dir === 'up' ? -innerHeight : 40;
    card.style.transition = 'transform .38s ease-in, opacity .38s ease-in';
    card.style.transform = `translate(${x}px,${y}px) rotate(${x / 60}deg)`;
    card.style.opacity = '0';
    card.querySelector(`.stamp.${dir}`).style.opacity = 1;
    setTimeout(() => onSwipe(dir), 320);
  }
  card.addEventListener('pointerdown', e => {
    if (done || e.button > 0 || e.target.closest('a,button,.trailer')) return;
    start = { x: e.clientX, y: e.clientY };
    dx = dy = 0;
    if (!card.classList.contains('flipped')) {
      card.setPointerCapture(e.pointerId);
      card.style.transition = 'none';
    }
  });
  card.addEventListener('pointermove', e => {
    if (!start) return;
    dx = e.clientX - start.x; dy = e.clientY - start.y;
    if (card.classList.contains('flipped')) return;
    card.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 22}deg)`;
    paint();
  });
  card.addEventListener('pointerup', () => {
    if (!start) return;
    start = null;
    if (Math.hypot(dx, dy) < 8) { reset(); onTap(); return; }
    if (card.classList.contains('flipped')) return;
    if (dy > Y && dy > Math.abs(dx)) fly('down');
    else if (-dy > Y && -dy > Math.abs(dx)) fly('up');
    else if (dx > X) fly('right');
    else if (dx < -X) fly('left');
    else reset();
  });
  card.addEventListener('pointercancel', () => { start = null; if (!card.classList.contains('flipped')) reset(); });
  return { fly };
}
