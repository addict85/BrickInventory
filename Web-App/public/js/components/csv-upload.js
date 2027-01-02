// The CSV uploads of parts, minifigures, wishlist and price alerts: one message with „Rückgängig“ for all four.
// Apart from components.js, because the undo comes from deletion.js, which reaches back to components.js.
import { api } from '../generic/api.js';
import { byId } from '../generic/dom.js';
import { counted } from '../generic/format.js';
import { toast, showError } from '../generic/messages.js';
import { tText } from '../../i18n.js';
import { offerUndo } from './deletion.js';
import { refusedRows, showRefusedRows } from './csv-result.js';

/**
 * Skipped rows and hints go into the message, otherwise a patchy import looks complete.
 * @typedef {{ success: boolean, error?: string, added?: number, updated?: number, errors?: number,
 *   skipped?: number, skipped_hint?: string, import_id?: string, [field: string]: unknown }} CsvResult
 * @param {{ field: string, path: string, fields?: Record<string, string>,
 *           show?: (running: boolean) => void, hints?: (d: CsvResult) => unknown[],
 *           after?: () => unknown }} o `after` redraws the view, after the import's undo
 * @returns {Promise<CsvResult | null>} the response on success, otherwise null
 */
export async function uploadCsv(o) {
  const fi = byId(o.field);
  if (!fi?.files?.[0]) return null;
  const fd = new FormData();
  fd.append('file', fi.files[0]);
  for (const [k, v] of Object.entries(o.fields ?? {})) fd.append(k, v);
  o.show?.(true);
  /** @type {CsvResult} */
  const d = await api('POST', o.path, fd);
  fi.value = '';
  o.show?.(false);
  if (!d.success) {
    showError(d);
    return null;
  }
  const extra = (o.hints?.(d) ?? []).filter(Boolean);
  const extraText = [d.skipped_hint, ...extra].filter(Boolean).join(' — ');
  const message =
    tText('import.summary', {
      added: d.added,
      updated: d.updated,
      errors: counted('common.n_errors', Number(d.errors) || 0),
    }) + (extraText ? ` — ${extraText}` : '');
  const tone = d.errors || d.skipped || extra.length ? 'info' : 'success';
  // The server journals the run, so the import starts without a question and is taken back from here.
  const importId = d.import_id;
  const report = () => {
    if (typeof importId === 'string')
      offerUndo(message, { tone, undo: () => undoImport(importId), after: o.after, done: tText('import.undone') });
    else toast(message, tone);
  };
  // The undo waits behind the dialog: its seconds would run out while the reasons are read.
  const refused = refusedRows(d.results);
  if (refused.length) showRefusedRows(message, refused, report);
  else report();
  return d;
}

/** @param {string} importId @returns {Promise<boolean>} */
async function undoImport(importId) {
  const d = await api('POST', '/v2/imports/undo', { import_id: importId });
  if (d.success) return true;
  showError(d);
  return false;
}
