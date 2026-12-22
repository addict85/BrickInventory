// The finance page while it loads and when loading failed: skeletons in place of the figures, and the filters held.

import { listLoadError } from '../../components/components.js';
import { tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { G, queryAll, setHtml } from '../../generic/dom.js';
import { hasCurve } from '../../components/value-curve.js';
import { frameFailed, frameLoading } from '../../components/view-frame.js';

/** Placeholder for a metric while it loads — "—" would mean "no value". */
const VALUE_SKELETON = html`<span class="skeleton-row skeleton-value" aria-hidden="true"></span>`;

/** All metrics load the same way: skeleton instead of "—", including profit/loss. */
const METRICS = ['fin-cost-basis', 'fin-value', 'fin-total-pnl', 'fin-paid', 'portfolio-current'];

/** Placeholder while loading; an existing table stays put. @returns {boolean} whether a table was already there */
export function financeLoading() {
  const hadTable = !!G('fin-tbl').querySelector('table');
  if (!hadTable) frameLoading(G('fin-tbl'), { label: tRaw('finance.fetch_prices') });
  G('fin-sum').hidden = false;
  if (!G('fin-sum').dataset.loaded) {
    G('fin-sum').setAttribute('aria-busy', 'true');
    for (const id of METRICS) setHtml(G(id), VALUE_SKELETON);
  }
  // A previous error does not linger while reloading.
  const chart = G('portfolio-chart');
  if (chart?.querySelector('.error-state')) frameLoading(chart, { kind: 'area' });
  return hadTable;
}

/** Reason and "retry" once; cards without a number go (five "—" looked like an empty collection).
 * @param {Parameters<typeof listLoadError>[1]} d
 * @param {boolean} hadTable @returns {boolean} true if it was an error */
export function financeFailed(d, hadTable) {
  const inBox = !hadTable && !hasCurve();
  const target = G(inBox ? 'portfolio-chart' : 'fin-tbl');
  const title = tRaw('finance.error_title');
  if (!frameFailed(target, d, { again: 'loadFinance', keep: hadTable, title: title })) return false;
  if (inBox) {
    setHtml(G('fin-tbl'), '');
    // loadPortfolioChart() frees them again as soon as a history is there.
    for (const b of document.querySelectorAll('.period-choice .period-btn')) b.setAttribute('disabled', '');
    filterEnabled(false);
  }
  if (!G('fin-sum').dataset.loaded) {
    G('fin-sum').removeAttribute('aria-busy');
    G('fin-sum').hidden = true;
    G('portfolio-current').textContent = '—';
  }
  return true;
}

/** Without a list there is nothing to filter, so the controls hide. @param {boolean} enabled */
export function filterEnabled(enabled) {
  for (const el of queryAll('#fin-filter button, #fin-search')) {
    /** @type {HTMLButtonElement} */ (el).disabled = !enabled;
  }
  G('tab-finance')?.classList.toggle('finances-error', !enabled);
}
