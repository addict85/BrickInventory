// The set CSV import's preview: what the file would write (new sets, more copies of sets already there,
// lines with errors), before anything is written. The import starts only from its button.
import { G, ico, setHtml } from '../generic/dom.js';
import { html } from '../core/escaping.js';
import { tRaw } from '../../i18n.js';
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
    G('csvp-summary'),
    html`${p.new_rows ? summaryLine('plus', 'ok', tRaw('csv.preview_new', { n: p.new_rows })) : ''}${
      p.increased_rows ? summaryLine('ok', 'ok', tRaw('csv.preview_more', { n: p.increased_rows })) : ''
    }${errors ? summaryLine('error', 'er', tRaw('csv.preview_errors_n', { n: errors })) : ''}`,
  );
  const where = (/** @type {number | null} */ row) => (row ? `${tRaw('csv.row', { n: row })} · ` : '');
  setHtml(
    G('csvp-errors'),
    html`${p.errors.map(e => html`<li>${where(e.row)}${e.set_number ? `${e.set_number}: ` : ''}${e.error}</li>`)}${unreadable.map(
      n => html`<li>${where(n)}${tRaw('csv.preview_unreadable')}</li>`,
    )}`,
  );
  G('csvp-errors-wrap').hidden = !errors;
  const rows = p.new_rows + p.increased_rows;
  const start = G('csvp-start');
  start.textContent = tRaw('csv.preview_start', { n: rows });
  start.disabled = !rows;
}

/**
 * Shows the preview and waits for the choice.
 * @param {string} fileName @param {number} total @param {Preview} preview @param {number[]} unreadable
 * @returns {Promise<boolean>} true: import
 */
export function confirmCsvPreview(fileName, total, preview, unreadable) {
  const modal = mountView(previewTemplate);
  G('csvp-file').textContent = `${fileName} · ${tRaw('csv.rows_read', { n: total })}`;
  fill(preview, unreadable);
  modal.classList.add('open');
  return new Promise(resolve => {
    /** @param {boolean} go */
    const done = go => {
      modal.classList.remove('open');
      G('csvp-start').onclick = null;
      G('csvp-cancel').onclick = null;
      G('csvp-close').onclick = null;
      modal.onclick = null;
      resolve(go);
    };
    G('csvp-start').onclick = () => done(true);
    G('csvp-cancel').onclick = () => done(false);
    G('csvp-close').onclick = () => done(false);
    modal.onclick = e => {
      if (e.target === modal) done(false);
    };
  });
}
