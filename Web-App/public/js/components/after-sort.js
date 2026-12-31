// After a sort button in a column head redrew its table: the button keeps the focus, and the reader sees the
// new order from its first row. The head sticks while the page scrolls, so the button may have been pressed
// far down in the old order.

/** @param {HTMLElement | null} button the redrawn sort button */
export function afterSort(button) {
  if (!button) return;
  button.focus({ preventScroll: true });
  const box = button.closest('.tw');
  const bars = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  if (box && box.getBoundingClientRect().top < bars) box.scrollIntoView({ block: 'start', behavior: 'instant' });
}
