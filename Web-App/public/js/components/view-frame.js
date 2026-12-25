// What stands in a view's place while its content cannot: loading, empty, failed. Every view sets these
// three through here (the head is generic/page-head.js), so a reader meets one spinner, one "nothing here"
// and one "try again" everywhere, and a screen reader hears each the same way.
import { tText } from '../../i18n.js';
import { SafeHtml, html } from '../core/escaping.js';
import { emptyState, setHtml } from '../generic/dom.js';
import { listLoadError, loadDisplay, skeletonRows, skeletonTiles } from './components.js';

/**
 * @typedef {object} Loading
 * @property {'tiles' | 'part-tiles' | 'rows' | 'block' | 'area'} [kind] the shape of what comes: tiles of sets
 *   or parts, list rows, a block of text lines, or an area (a chart)
 * @property {number} [count] placeholders for tiles and rows
 * @property {string} [label] what is awaited, for screen readers; "Loading…" without
 * @property {string} [class] an extra class on a block or area
 */

/** Placeholders in the shape of what comes. @param {Element | null | undefined} target @param {Loading} [o] */
export function frameLoading(target, o = {}) {
  if (!target) return;
  const label = o.label || tText('common.loading');
  const kind = o.kind ?? 'block';
  if (kind === 'tiles' || kind === 'part-tiles')
    setHtml(target, skeletonTiles(o.count ?? 8, label, kind === 'tiles' ? 'set' : 'part'));
  else if (kind === 'rows') setHtml(target, skeletonRows(o.count ?? 4, label));
  else setHtml(target, loadDisplay(o.label ?? '', { small: kind === 'area', ...(o.class ? { class: o.class } : {}) }));
}

/**
 * Nothing to show: icon, one sentence and the next step. `compact` for a list inside a section, where the
 * large state would outweigh the section; it keeps the same parts.
 * @param {Element | null | undefined} target
 * @param {Parameters<typeof emptyState>[0] & { compact?: boolean } | SafeHtml} o a ready state from a component, or its parts
 */
export function frameEmpty(target, o) {
  if (!target) return;
  if (SafeHtml.isMarked(o)) {
    setHtml(target, o);
    return;
  }
  const { compact, ...parts } = o;
  setHtml(target, compact ? html`<div class="empty-compact">${emptyState(parts)}</div>` : emptyState(parts));
}

/**
 * Loading failed: a list already shown stays with a message, else the error state with "try again".
 * @template D
 * @param {HTMLElement | null} target
 * @param {D} d the answer of api()
 * @param {Parameters<typeof listLoadError>[2]} o
 * @returns {d is Extract<D, { success: false }>} true if the caller should stop
 */
export function frameFailed(target, d, o) {
  return listLoadError(target, d, o);
}
