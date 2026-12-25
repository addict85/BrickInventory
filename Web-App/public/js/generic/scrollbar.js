// Own scroll bar for the whole application; from outside it only needs byId().
import { html } from '../core/escaping.js';
import { byId, setHtml } from './dom.js';
import { viewState } from '../core/view-state.js';

const scrollbarState = viewState(() => ({
  // One scroll bar for the whole page at the right edge: a scroll box per view would sit mid-window and
  // measure loading against the box instead of the window.
  /**
   * Whoever wants to show a label while dragging sets a function here.
   * @type {(() => string | null | undefined) | null}
   */
  scrollLabelFn: null,
}));
/** @param {(() => string | null | undefined) | null} fn */
export function setScrollLabel(fn) {
  scrollbarState.scrollLabelFn = fn;
}

function _scrollableArea() {
  const doc = document.documentElement;
  return Math.max(0, doc.scrollHeight - window.innerHeight);
}

/** Handle size and position from the scroll state — as with a real bar. */
function drawScrollbar() {
  const bar = byId('app-scrollbar'),
    thumb = byId('app-scrollbar-thumb');
  if (!bar || !thumb) return;
  const rollbar = _scrollableArea();
  // If everything fits into the window, there is nothing to scroll — then no bar either.
  if (rollbar < 8) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const track = bar.clientHeight;
  const share = window.innerHeight / document.documentElement.scrollHeight;
  const height = Math.max(32, Math.round(track * share));
  const maxTop = Math.max(0, track - height);
  const progress = window.scrollY / rollbar;
  thumb.style.height = height + 'px';
  thumb.style.top = Math.round(maxTop * Math.min(1, Math.max(0, progress))) + 'px';
}

/**
 * Create the bar element from JavaScript: app.bundle.js runs as soon as the parser reaches it, and a
 * <div> behind it in the markup did not exist yet at startup — the bar was silently missing.
 */
function _createScrollbar() {
  /** @type {HTMLElement} */
  let bar = byId('app-scrollbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'app-scrollbar';
    bar.hidden = true;
    setHtml(bar, html`<div id="app-scrollbar-thumb"></div><div id="app-scrollbar-label"></div>`);
    document.body.appendChild(bar);
  }
  return bar;
}

export function initScrollbar() {
  const bar = _createScrollbar();
  const thumb = byId('app-scrollbar-thumb'),
    label = byId('app-scrollbar-label');
  if (!bar || !thumb) return;
  let drag = false,
    grabOffset = 0;

  // Throttled by requestAnimationFrame: drawScrollbar() reads layout, which per scroll event is sluggish.
  let requested = false;
  const retrace = () => {
    if (requested) return;
    requested = true;
    requestAnimationFrame(() => {
      requested = false;
      drawScrollbar();
    });
  };
  window.addEventListener('scroll', retrace, { passive: true });
  window.addEventListener('resize', retrace, { passive: true });
  // The page height changes when loading more tiles without scrolling — without this observation
  // the handle would stay at its old size. Read after the frame, where the layout is clean: inside it
  // the page was laid out once more, in the same task as the rows a list had just drawn.
  let after = false;
  const retraceAfterFrame = () => {
    if (after) return;
    after = true;
    setTimeout(() => {
      after = false;
      drawScrollbar();
    }, 0);
  };
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(retraceAfterFrame).observe(document.body);
  }

  const roles = (/** @type {number} */ clientY) => {
    const r = bar.getBoundingClientRect();
    const height = thumb.offsetHeight;
    const maxTop = Math.max(1, r.height - height);
    const top = Math.min(maxTop, Math.max(0, clientY - r.top - grabOffset));
    window.scrollTo({ top: (top / maxTop) * _scrollableArea() });
    if (label) {
      const text = scrollbarState.scrollLabelFn ? scrollbarState.scrollLabelFn() : null;
      label.textContent = text || '';
      label.hidden = !text;
      label.style.top = top + height / 2 + 'px';
    }
  };
  const start = (/** @type {MouseEvent | TouchEvent} */ ev) => {
    const y = 'touches' in ev ? ev.touches[0].clientY : ev.clientY;
    const tr = thumb.getBoundingClientRect();
    // Tapped next to the handle: first jump there, then grab — as with an ordinary scroll bar.
    grabOffset = y >= tr.top && y <= tr.bottom ? y - tr.top : thumb.offsetHeight / 2;
    drag = true;
    bar.classList.add('dragging');
    roles(y);
    ev.preventDefault();
  };
  const move = (/** @type {MouseEvent | TouchEvent} */ ev) => {
    if (!drag) return;
    roles('touches' in ev ? ev.touches[0].clientY : ev.clientY);
    ev.preventDefault();
  };
  const end = () => {
    if (!drag) return;
    drag = false;
    bar.classList.remove('dragging');
    // Give the label back to the CSS rule for .dragging: a leftover hidden=false is harmless, but an
    // empty drag would otherwise keep it hidden for the next one.
    if (label) label.hidden = false;
  };

  bar.addEventListener('mousedown', start);
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  bar.addEventListener('touchstart', start, { passive: false });
  bar.addEventListener('touchmove', move, { passive: false });
  bar.addEventListener('touchend', end);
  drawScrollbar();
}
