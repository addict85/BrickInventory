// What the import dialog and the bar's detail panel draw from one status, and the dialog's end.
import { html } from '../core/escaping.js';
import { ico, byId, setHtml, queryOne } from '../generic/dom.js';
import { tText } from '../../i18n.js';
import { fmtPct } from '../generic/format.js';
import { csvLogLine, importCounter, logRow, setProgBar } from '../generic/progress-steps.js';
import { viewState } from '../core/view-state.js';

/** @typedef {import('../../../frontend-types/contract').CsvImportStatus} ImportStatus */
/** @typedef {NonNullable<ImportStatus['results']>} ImportRows */

const importDialogState = viewState(() => ({
  /** How many results stand in the list. */
  logged: 0,
  /** @type {ImportRows} */
  failed: [],
}));

/** An empty list for the next run or the next look at the last one. */
export function clearImportLog() {
  importDialogState.logged = 0;
  importDialogState.failed = [];
  byId('csv-log').replaceChildren();
  byId('btn-failed-rows').hidden = true;
}

/** Adds the results the list does not show yet. The import's own loop and the header bar both hear every
 * state; counting what stands in the list, not what each has heard, keeps a row from appearing twice or never.
 * @param {ImportStatus} s */
export function drawImportLog(s) {
  const log = byId('csv-log');
  const results = s.results ?? [];
  for (const r of results.slice(importDialogState.logged)) {
    const row = logRow(r, r.code === 'import_timeout' ? tText('csv.timeout_retry') : '');
    if (row) log.append(csvLogLine(row.text, row.kind));
  }
  if (results.length > importDialogState.logged) log.scrollTop = log.scrollHeight;
  importDialogState.logged = Math.max(importDialogState.logged, results.length);
}

/** The rows «Fehler als CSV» writes: those of the result on show. */
export const failedRows = () => importDialogState.failed;

/** The status line of a finished import. @param {ImportStatus} s */
const finishedLine = s => `${tText('csv.rows_read', { n: s.total ?? 0 })} · ${importCounter(s)}`;

/** Whether the dialog shows the import: adding a single set uses the same one, and keeps it. */
export const dialogShowsImport = () => !byId('csv-log').hidden;

/** "✓ 3 übernommen · ⚠ 1 Warnung · ✕ 2 Fehler" above the list: the result at a glance, the lines below.
 * @param {ImportStatus} s */
function showImportSummary(s) {
  const part = (/** @type {string} */ icon, /** @type {string} */ kind, /** @type {string} */ text) =>
    html`<span class="csv-summary-${kind}">${ico(icon)}${text}</span>`;
  const parts = [
    part('ok', 'ok', tText('csv.summary_ok', { n: s.ok ?? 0 })),
    ...(s.warn ? [part('warning', 'warn', tText('csv.warnings_n', { n: s.warn }))] : []),
    ...(s.err ? [part('error', 'er', tText('csv.errors_n', { n: s.err }))] : []),
  ];
  const box = byId('csv-summary');
  setHtml(box, html`${parts.map((p, i) => (i ? html` · ${p}` : p))}`);
  box.hidden = false;
  // Something was booked: it can be taken back as long as the server keeps the run (24 h).
  byId('btn-undo-import').hidden = !(s.results || []).some(r => r.success);
  importDialogState.failed = (s.results || []).filter(r => !r.success);
  byId('btn-failed-rows').hidden = !importDialogState.failed.length;
}

/** Finished: "close" instead of "minimize" — a finished import does not keep running in the background; the
 * title no longer shows the turning arrows of a running job. With the set import's state, its whole result.
 * @param {ImportStatus} [s] */
export function showImportCompletion(s) {
  setHtml(byId('prog-title-icon'), ico('ok'));
  if (s) {
    setProgBar(100);
    byId('prog-set-name').textContent = '';
    byId('prog-footer').textContent = finishedLine(s);
    drawImportLog(s);
    showImportSummary(s);
  }
  const close = byId('btn-close-import');
  if (close) close.hidden = false;
  const small = queryOne('#progress-overlay .prog-minimize');
  // The end hides "cancel" and "minimize"; whoever stood on one would otherwise fall out of the modal dialog onto <body>.
  const active = document.activeElement;
  if (active === small || active === byId('btn-cancel-import') || !byId('progress-overlay')?.contains(active))
    close?.focus();
  if (small) small.hidden = true;
}

/** @typedef {{ running: boolean, done: number, total: number, pct: number }} ImportBarProgress */

/** The overlay while it is open (also in the second window or after minimizing). @param {ImportStatus} s
 * @param {ImportBarProgress} p */
export function importBarOverlay(s, p) {
  if (!byId('progress-overlay')?.classList.contains('open') || !dialogShowsImport()) return;
  const { done, total } = p;
  byId('prog-title-txt').textContent = tText('csv.import_title');
  drawImportLog(s);
  // The end is showImportCompletion()'s.
  if (!p.running) return;
  setProgBar(p.pct);
  byId('prog-footer').textContent = `${tText('csv.items_progress', { done, total })} (${importCounter(s)})`;
  const waiting = done === 0 ? tText('csv.waiting') : '';
  byId('prog-set-name').textContent = s.current ? tText('csv.processing', { set: s.current, done, total }) : waiting;
}

/** The detail area. @param {ImportStatus} s @param {ImportBarProgress} p */
export function importBarDetails(s, p) {
  const { done, total } = p;
  const gpw = byId('import-bar-prog-wrap');
  if (gpw && p.running) {
    byId('import-bar-panel-fill').style.width = p.pct + '%';
    byId('import-bar-panel-footer').textContent =
      `${tText('csv.items_progress', { done, total })} (${fmtPct(p.pct, { sign: false, places: 0 })})`;
    if (s.current) byId('import-bar-panel-set').textContent = tText('csv.processing', { set: s.current, done, total });
  }
  byId('import-bar-stats').textContent = [
    tText('csv.ok_n', { n: s.ok || 0 }),
    tText('csv.warnings_n', { n: s.warn || 0 }),
    tText('csv.errors_n', { n: s.err || 0 }),
  ].join(' · ');
}
