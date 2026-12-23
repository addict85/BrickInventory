// The point below a paged list: once it comes near the screen, the next page loads. One watcher per
// element; without IntersectionObserver the window's scroll asks instead.

/** Lead time, so a page is there before the end becomes visible. */
const LEAD_PX = 600;
/** @type {WeakSet<Element>} */
const _watched = new WeakSet();

/** @param {Element | null} end @param {() => void} near called whenever the end comes within LEAD_PX */
export function watchListEnd(end, near) {
  if (!end || _watched.has(end)) return;
  _watched.add(end);
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(es => es.some(e => e.isIntersecting) && near(), { rootMargin: `${LEAD_PX}px` }).observe(
      end,
    );
    return;
  }
  const check = () => end.getBoundingClientRect().top < window.innerHeight + LEAD_PX && near();
  window.addEventListener('scroll', check, { passive: true });
}

/** Whether the end stands within LEAD_PX now; the observer only reports changes. @param {Element | null} end */
export function listEndNear(end) {
  return !!end && end.getBoundingClientRect().top < window.innerHeight + LEAD_PX;
}
