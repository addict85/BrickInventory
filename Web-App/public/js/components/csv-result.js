// What a CSV import of parts, minifigures, wanted list or price alerts refused: line, number and reason.
import { byId, setHtml } from '../generic/dom.js';
import { html } from '../core/escaping.js';
import { tText } from '../../i18n.js';
import { mountView } from '../generic/templates.js';
import resultTemplate from '../../../views/shell/csv-result.html';

/** @typedef {{ row?: number | null, action?: string, error?: string | null, part_number?: string,
 *              fig_number?: string, set_number?: string }} ImportedRow */

/** @param {unknown} results the rows of the server's answer @returns {ImportedRow[]} the refused ones */
export const refusedRows = results =>
  (Array.isArray(results) ? results : []).filter((/** @type {ImportedRow} */ r) => r.action === 'error');

/**
 * Shows the refused lines until the reader closes them: a toast is gone before anyone has read the reasons.
 * @param {string} summary @param {ImportedRow[]} refused @param {() => void} closed
 */
export function showRefusedRows(summary, refused, closed) {
  const modal = mountView(resultTemplate);
  byId('csvr-summary').textContent = summary;
  setHtml(
    byId('csvr-errors'),
    html`${refused.map(r => {
      const number = r.part_number || r.fig_number || r.set_number;
      return html`<li>${r.row ? `${tText('csv.row', { n: r.row })} · ` : ''}${number ? `${number}: ` : ''}${r.error || tText('settings.error')}</li>`;
    })}`,
  );
  const close = () => {
    modal.classList.remove('open');
    for (const el of [modal, byId('csvr-close'), byId('csvr-ok')]) el.onclick = null;
    closed();
  };
  byId('csvr-close').onclick = close;
  byId('csvr-ok').onclick = close;
  modal.onclick = e => {
    if (e.target === modal) close();
  };
  modal.classList.add('open');
}
