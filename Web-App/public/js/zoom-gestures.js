// Zoom by Ctrl/Cmd + wheel and by two fingers on a container that renders its content itself (the
// PDF viewer): the page is zoomed and re-rendered instead of the browser scaling the viewport.
import { G } from './dom.js';
import { viewState } from './view-state.js';

const zoomGesturesState = viewState(() => ({
  /** @typedef {{ zoom: () => number, setZoom: (value: number, anchorX: number, anchorY: number) => void, step: number }} Zoom */
  /** @type {Zoom} */
  z: { zoom: () => 1, setZoom: () => {}, step: 1.25 },
  // ── Two-finger gesture ──────────────────────────────────────────────────────
  //
  // The browser can zoom by itself (the page has no user-scalable=no), but it zooms the viewport:
  // header and buttons grow along, and the image becomes soft because the canvas stays the same. Here
  // the PAGE is zoomed and re-rendered instead, which is why the viewer intercepts the gesture.
  pinchGap: 0,
  pinchZoom: 1,
}));

/**
 * Ctrl/⌘ + wheel zooms the PDF instead of the whole UI; without a modifier key the wheel keeps scrolling, because one
 * mostly pages through instructions. The pointer is the anchor.
 */
/** @param {WheelEvent} ev */
function wheel(ev) {
  if (!ev.ctrlKey && !ev.metaKey) return;
  ev.preventDefault();
  const container = G('pdf-viewer-pages');
  if (!container) return;
  const r = container.getBoundingClientRect();
  // Depending on the device deltaY is pixels, lines or pages — only the sign is reliable everywhere, the
  // magnitude is not. Hence a fixed step.
  const f = ev.deltaY < 0 ? zoomGesturesState.z.step : 1 / zoomGesturesState.z.step;
  zoomGesturesState.z.setZoom(zoomGesturesState.z.zoom() * f, ev.clientX - r.left, ev.clientY - r.top);
}

/** @param {Touch} t1 @param {Touch} t2 */
function fingerGap(t1, t2) {
  const dx = t1.clientX - t2.clientX,
    dy = t1.clientY - t2.clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

/** @param {TouchEvent} ev */
function touchStart(ev) {
  if (ev.touches.length !== 2) {
    zoomGesturesState.pinchGap = 0;
    return;
  }
  zoomGesturesState.pinchGap = fingerGap(ev.touches[0], ev.touches[1]);
  zoomGesturesState.pinchZoom = zoomGesturesState.z.zoom();
}

/** @param {TouchEvent} ev */
function touchMove(ev) {
  if (ev.touches.length !== 2 || !zoomGesturesState.pinchGap) return;
  ev.preventDefault();
  const container = G('pdf-viewer-pages');
  if (!container) return;
  const r = container.getBoundingClientRect();
  const now = fingerGap(ev.touches[0], ev.touches[1]);
  // The anchor is the middle between the fingers — the point both enclose.
  const mx = (ev.touches[0].clientX + ev.touches[1].clientX) / 2 - r.left;
  const my = (ev.touches[0].clientY + ev.touches[1].clientY) / 2 - r.top;
  zoomGesturesState.z.setZoom(zoomGesturesState.pinchZoom * (now / zoomGesturesState.pinchGap), mx, my);
}

/** @param {TouchEvent} ev */
function touchEnd(ev) {
  if (ev.touches.length < 2) zoomGesturesState.pinchGap = 0;
}

/**
 * Once per container; passive:false where preventDefault() must stop the browser's own zoom.
 * @param {HTMLElement} container @param {Zoom} zoom
 */
export function attachZoomGestures(container, zoom) {
  zoomGesturesState.z = zoom;
  container.addEventListener('wheel', wheel, { passive: false });
  container.addEventListener('touchstart', touchStart, { passive: true });
  container.addEventListener('touchmove', touchMove, { passive: false });
  container.addEventListener('touchend', touchEnd, { passive: true });
  container.addEventListener('touchcancel', touchEnd, { passive: true });
}
