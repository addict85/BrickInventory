import { emit } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { LANG, t, tText } from '../../../i18n.js';
import { errorMessage, api, apiData, stream } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { fmtPct } from '../../generic/format.js';
import { toast, showError } from '../../generic/messages.js';
import {
  importBarStart,
  csvPollActive,
  hideProgress,
  showProgress,
  setCsvPollActive,
  showImportCompletion,
  drawImportLog,
  failedRows,
} from '../../components/progress.js';
import { importCounter, setProgBar } from '../../generic/progress-steps.js';
import { confirmDelete } from '../../generic/confirm-prompt.js';
import { confirmCsvPreview } from '../../components/csv-preview.js';

// Set CSV import from the gallery: preflight check, the job's stream, and polling if the stream drops.
// CSV import via SSE stream — choosing a file starts the import directly (like the parts import)
async function startSetCsvImport() {
  const fi = byId('csv-file');
  const file = fi.files?.[0];
  if (!file) {
    toast(tText('csv.select_file'), 'error');
    return;
  }
  const formData = () => {
    const fd = new FormData();
    fd.append('file', file);
    return fd;
  };
  // Read first and show what would be written: an import tops up sets already there (adding a single
  // set refuses them) and skips lines with errors. Nothing is written before the preview's button.
  const preflight = await api('POST', '/v2/sets/import/csv?check=1', formData());
  if (!preflight.success) {
    showError(preflight);
    fi.value = '';
    return;
  }
  const preview = preflight.preview ?? {
    new_rows: Math.max(0, (preflight.total ?? 0) - (preflight.existing ?? 0)),
    increased_rows: preflight.existing ?? 0,
    errors: [],
  };
  if (!(await confirmCsvPreview(file.name, preflight.total ?? 0, preview, preflight.skipped_rows ?? []))) {
    fi.value = '';
    return;
  }
  showProgress(tText('csv.import_title'), true);
  try {
    // Start import job (returns immediately)
    const startData = await api('POST', '/v2/sets/import/csv', formData());
    if (!startData.success) {
      hideProgress();
      showError(startData);
      return;
    }
    const total = startData.total;
    // Name any skipped rows — the import keeps running regardless, but anyone who sends 500 rows and
    // gets 498 imported should find out.
    if (startData.skipped_hint) toast(startData.skipped_hint, 'info');
    byId('prog-footer').textContent = tText('csv.items_progress', { done: 0, total });
    byId('prog-set-name').textContent = tText('csv.waiting');

    setCsvPollActive(true);
    importBarStart(); // show the global bar (this window and others)
    byId('btn-cancel-import').hidden = false;

    // Progress preferably via SSE; a polling fallback only on failure.
    const ctx = { total: total ?? 0, prevDone: /** @type {number | null | undefined} */ (-1) };
    // Without `?token=`: the cookie carries the channel, a token in the address would just be the
    // session token sitting in the log.

    await /** @type {Promise<void>} */ (
      new Promise(resolve => {
        let settled = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };

        const s = stream(`/v2/sets/import/csv/stream?language=${encodeURIComponent(LANG)}`, {
          event: state => {
            if (csvApplyOverlayStatus(state, ctx, fi)) {
              s?.close();
              finish();
            }
          },
          // Stream gone → fall back to polling
          error: () => {
            if (!settled) csvPollLoop(ctx, fi).then(finish);
          },
        });
        if (!s) csvPollLoop(ctx, fi).then(finish);
      })
    );
  } catch (e) {
    hideProgress();
    toast(errorMessage(e), 'error');
  }
}
/** @typedef {{ total: number, prevDone: number | null | undefined }} CsvOverlayCtx */

/** The progress bar in the header. @param {number} done @param {number} total */
function showHeaderProgress(done, total) {
  const _p = total > 0 ? Math.round((done / total) * 100) : 0;
  const _b = byId('global-import-bar');
  if (!_b) return;
  _b.hidden = false;
  byId('import-bar-fill').style.width = _p + '%';
  byId('import-bar-text').textContent = done + '/' + total + ' (' + fmtPct(_p, { sign: false, places: 0 }) + ')';
}

/** @param {import('../../components/progress.js').ImportStatus} s @param {CsvOverlayCtx} ctx */
function showCsvProgress(s, ctx) {
  const total = ctx.total;
  ctx.prevDone = s.done;
  const done = s.done ?? 0;
  setProgBar(total > 0 ? (done / total) * 95 : 0);
  byId('prog-footer').textContent = `${tText('csv.items_progress', { done, total })} (${importCounter(s)})`;
  const waiting = done === 0 && s.status === 'running' ? tText('csv.waiting') : '';
  byId('prog-set-name').textContent = s.current ? tText('csv.processing', { set: s.current, done, total }) : waiting;
  showHeaderProgress(done, total);
  drawImportLog(s);
}

/** The end of a successful import: the result and the reload.
 * @param {import('../../components/progress.js').ImportStatus} s @param {HTMLInputElement | null} fi */
function finishCsvImport(s, fi) {
  showImportCompletion(s);
  if ((s.err ?? 0) > 0) {
    const errorList = failedRows().map(r => r.set_number + ': ' + (r.error || '?'));
    console.warn('[CSV import] errors: ' + errorList.join('; '));
  }
  const counter = importCounter(s);
  emit('collectionLoad');
  // The open dialog already says it at the top; a red toast on top repeated it. Minimized, the toast reports.
  if (!byId('progress-overlay').classList.contains('open'))
    toast(tText('csv.import_message', { result: counter }), s.err ? 'error' : s.warn ? 'info' : 'success');
  if (fi) fi.value = '';
}

/** «Import rückgängig»: the server takes back the account's last run (src/sets/csvImport/csvImport.ts). */
async function undoSetCsvImport() {
  hideProgress();
  if (
    !(await confirmDelete(tText('csv.undo_title'), tText('csv.undo_text'), 'delete', {
      button: 'csv.undo',
      kind: 'btn-danger',
    }))
  )
    return;
  const d = await api('POST', '/v2/sets/import/csv/undo');
  if (!d.success) {
    showError(d);
    return;
  }
  byId('btn-undo-import').hidden = true;
  toast(tText('csv.undone', { removed: d.sets_removed, reduced: d.sets_reduced }), 'success');
  emit('setsChanged');
}

/** The columns the import reads back; line and reason behind them are for the reader only. */
const SOURCE_COLUMNS = ['quantity', 'purchase_price', 'condition', 'acquired_at', 'missing_parts'];

/** A field of the file. A spreadsheet would run one that starts like a formula; the import takes the apostrophe
 * off again (defusingUndo in src/contract/csvFormat.ts). @param {unknown} v */
function csvCell(v) {
  const s = String(v ?? '');
  const safe = /^[\s=+\-@]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The rows that failed, as a CSV to correct and read in again: with everything the file said about them, or
 * the corrected sets would come in as one new copy at today's market price. */
function downloadFailedRows() {
  const rows = failedRows().map(r => [r.set_number, ...SOURCE_COLUMNS.map(c => r.source?.[c]), r.row, r.error]);
  const lines = [['set_number', ...SOURCE_COLUMNS, 'row', 'error'], ...rows].map(r => r.map(csvCell).join(','));
  const url = URL.createObjectURL(new Blob([`${lines.join('\n')}\n`], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = tText('csv.failed_rows_file');
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Processes a CSV status object for the starting window's overlay. Returns true once the import is done.
/**
 * @param {import('../../components/progress.js').ImportStatus} s
 * @param {CsvOverlayCtx} ctx
 * @param {HTMLInputElement | null} fi
 */
function csvApplyOverlayStatus(s, ctx, fi) {
  if (!s.success) return true;
  if (s.done !== ctx.prevDone) showCsvProgress(s, ctx);
  if (s.status !== 'done' && s.status !== 'cancelled' && s.status !== 'error') return false;
  setCsvPollActive(false);
  byId('btn-cancel-import').hidden = true;
  setProgBar(100);
  if (s.status === 'error') {
    hideProgress();
    toast(s.error || t('csv.import_error'), 'error');
  } else finishCsvImport(s, fi);
  return true;
}

// Polling fallback for the starting window (only when SSE is unavailable).
/**
 * @param {{ total: number, prevDone: number | null | undefined }} ctx
 * @param {HTMLInputElement | null} fi
 */
async function csvPollLoop(ctx, fi) {
  while (csvPollActive()) {
    await new Promise(r => setTimeout(r, 1500));
    if (!csvPollActive()) break;
    try {
      // apiData instead of api: api() would overwrite the `status` field with the HTTP status, and the
      // loop would never end.
      const s = await apiData('GET', '/v2/sets/import/csv/status');
      if (s && csvApplyOverlayStatus(/** @type {import('../../components/progress.js').ImportStatus} */ (s), ctx, fi))
        break;
    } catch (e) {
      console.warn('Poll error:', e);
    }
  }
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
registerActions({
  startSetCsvImport,
  downloadFailedRows,
  undoSetCsvImport,
});
