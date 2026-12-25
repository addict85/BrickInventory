// The set CSV import's preview: what the file would write (new sets, more copies of sets already there,
// lines with errors), before anything is written. The import starts only from its button.
import { byId, ico, setHtml } from '../generic/dom.js';
import { html } from '../core/escaping.js';
import { tText } from '../../i18n.js';
import { mountView } from '../generic/templates.js';
import previewTemplate from '../../../views/gallery/csv-preview.html';

/** @typedef {{ row: number | null, set_number: string, error: string }} PreviewError */
/** @typedef {{ new_rows: number, increased_rows: number, errors: PreviewError[] }} Preview */

/** One line of the summary: a mark seen and a word heard, so the kind does not hang on colour.
 * @param {string} icon @param {string} kind @param {string} text */
const summaryLine = (icon, kind, text) => html`<li class="csv-summary-${kind}">${ico(icon)}<span>${text}</span></li>`;

/** @param {Preview} p @param {number[]} unreadable */
function fill(p, unreadable) {
  const errors = p.errors.length + unreadable.length;
  setHtml(
    byId('csvp-summary'),
    html`${p.new_rows ? summaryLine('plus', 'ok', tText('csv.preview_new', { n: p.new_rows })) : ''}${
      p.increased_rows ? summaryLine('ok', 'ok', tText('csv.preview_more', { n: p.increased_rows })) : ''
    }${errors ? summaryLine('error', 'er', tText('csv.preview_errors_n', { n: errors })) : ''}`,
  );
  const where = (/** @type {number | null} */ row) => (row ? `${tText('csv.row', { n: row })} · ` : '');
  setHtml(
    byId('csvp-errors'),
    html`${p.errors.map(e => html`<li>${where(e.row)}${e.set_number ? `${e.set_number}: ` : ''}${e.error}</li>`)}${unreadable.map(
      n => html`<li>${where(n)}${tText('csv.preview_unreadable')}</li>`,
    )}`,
  );
  byId('csvp-errors-wrap').hidden = !errors;
  const rows = p.new_rows + p.increased_rows;
  const start = byId('csvp-start');
  start.textContent = tText('csv.preview_start', { n: rows });
  start.disabled = !rows;
}

/**
 * Shows the preview and waits for the choice.
 * @param {string} fileName @param {number} total @param {Preview} preview @param {number[]} unreadable
 * @returns {Promise<boolean>} true: import
 */
export function confirmCsvPreview(fileName, total, preview, unreadable) {
  const modal = mountView(previewTemplate);
  byId('csvp-file').textContent = `${fileName} · ${tText('csv.rows_read', { n: total })}`;
  fill(preview, unreadable);
  modal.classList.add('open');
  return new Promise(resolve => {
    /** @param {boolean} go */
    const done = go => {
      modal.classList.remove('open');
      byId('csvp-start').onclick = null;
      byId('csvp-cancel').onclick = null;
      byId('csvp-close').onclick = null;
      modal.onclick = null;
      resolve(go);
    };
    byId('csvp-start').onclick = () => done(true);
    byId('csvp-cancel').onclick = () => done(false);
    byId('csvp-close').onclick = () => done(false);
    modal.onclick = e => {
      if (e.target === modal) done(false);
    };
  });
}
