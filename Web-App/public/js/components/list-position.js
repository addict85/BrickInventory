// Where in a long list the screen stands («120–180 von 20'000»): a windowed list draws only what is near,
// so neither the scroll bar nor the drawn rows tell how far the list goes.
import { locale, tText } from '../../i18n.js';
import { byId } from '../generic/dom.js';

/**
 * @param {string} id the element that shows it
 * @param {number} first zero-based first entry in view
 * @param {number} last zero-based last entry in view; below `first` when none is
 * @param {number} total the whole list's length as the server counts it
 */
export function showListPosition(id, first, last, total) {
  const el = byId(id);
  if (!el) return;
  const shown = last >= first && total > 0;
  el.hidden = !shown;
  if (!shown) return;
  const n = (/** @type {number} */ x) => x.toLocaleString(locale());
  el.textContent = tText('list.position', { from: n(first + 1), to: n(Math.min(last + 1, total)), total: n(total) });
}
