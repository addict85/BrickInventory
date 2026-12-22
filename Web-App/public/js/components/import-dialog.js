// What the import dialog and the bar's detail panel draw from one status, and the dialog's end.
import { html } from '../core/escaping.js';
import { ico, byId, setHtml } from '../generic/dom.js';
import { tText } from '../../i18n.js';
import { fmtPct } from '../generic/format.js';
import { importCounter, setProgBar } from '../generic/progress-steps.js';

/** @typedef {import('../../../frontend-types/contract').CsvImportStatus} ImportStatus */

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
}

/** Finished: "close" instead of "minimize" — a finished import does not keep running in the background; the
 * title no longer shows the turning arrows of a running job. With the set import's state, its summary.
 * @param {ImportStatus} [s] */
export function showImportCompletion(s) {
  setHtml(byId('prog-title-icon'), ico('ok'));
  if (s) showImportSummary(s);
  const close = byId('btn-close-import');
  if (close) close.hidden = false;
  const small = /** @type {HTMLElement | null} */ (document.querySelector('#progress-overlay .prog-minimize'));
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
  if (!byId('progress-overlay')?.classList.contains('open')) return;
  const { done, total } = p;
  byId('prog-title-txt').textContent = tText('csv.import_title');
  setProgBar(p.pct);
  if (!p.running) {
    byId('prog-footer').textContent = `${tText('csv.finished')} ${importCounter(s)}`;
    byId('prog-set-name').textContent = '';
    return;
  }
  byId('prog-footer').textContent = `${tText('csv.items_progress', { done, total })} (${importCounter(s)})`;
  const waiting = done === 0 ? tText('csv.waiting') : '';
  byId('prog-set-name').textContent = s.current ? tText('csv.processing', { set: s.current, done, total }) : waiting;
}

/** The detail area. @param {ImportStatus} s @param {ImportBarProgress} p */
export function importBarDetails(s, p) {
  const { done, total } = p;
  setHtml(
    byId('import-bar-stats'),
    html`${Number(s.ok) || 0} ${ico('ok')} · ${Number(s.warn) || 0} ${ico('warning')} · ${Number(s.err) || 0} ${ico('error')}`,
  );
  const gpw = byId('import-bar-prog-wrap');
  if (gpw && p.running) {
    byId('import-bar-panel-fill').style.width = p.pct + '%';
    byId('import-bar-panel-footer').textContent =
      `${tText('csv.items_progress', { done, total })} (${fmtPct(p.pct, { sign: false, places: 0 })})`;
    if (s.current) byId('import-bar-panel-set').textContent = tText('csv.processing', { set: s.current, done, total });
  }
  byId('import-bar-stats').textContent = [
    `${s.ok || 0} ok`,
    tText('csv.warnings_n', { n: s.warn || 0 }),
    tText('csv.errors_n', { n: s.err || 0 }),
  ].join(' · ');
}
