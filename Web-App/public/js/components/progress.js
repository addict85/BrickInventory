// The import bar in the page header is a closed subject: to the outside importBarCheckOnLoad() and the
// 'loggedOut' event count, the rest is internals.
import { html } from '../core/escaping.js';
import { registerActions } from '../core/registry.js';
import { apiRaw, api, apiData, stream } from '../generic/api.js';
import { ico, G, setHtml } from '../generic/dom.js';
import { fmtPct } from '../generic/format.js';
import { toast } from '../generic/messages.js';
import { emit, subscribe } from '../core/events.js';
import { LANG, tRaw } from '../../i18n.js';
import { loggedInAccount } from '../core/state.js';
import { abortStream } from '../generic/import-stream.js';
import { addCsvLog, csvLogLine, importCounter, logRow, setProgBar } from '../generic/progress-steps.js';
import { viewState } from '../core/view-state.js';

const progressState = viewState(() => ({
  /** @type {ReturnType<typeof setInterval> | null} */
  importBarTimer: null, // Polling fallback timer (only if SSE fails)
  /**
   * @typedef {import('../../../frontend-types/contract').ImportRow} ImportResult
   * @typedef {import('../../../frontend-types/contract').CsvImportStatus} ImportStatus
   */
  /** @type {{ close: () => void } | null} */
  importBarSse: null, // active stream (SSE), if available
  importBarLastCount: 0,
  /** @type {number | null} */
  importBarCheckTimer: null,
  /** The result of the last completed import, as long as it is at most one day old. */
  /** @type {ImportStatus | null} */
  lastImport: null,
  csvPollActive: false,
}));

/** @typedef {{ running: boolean, done: number, total: number, pct: number }} ImportBarProgress */

/** The header bar. @param {ImportStatus} s @param {ImportBarProgress} p */
function importBarHeader(s, p) {
  const barEl = G('global-import-bar');
  if (!barEl) return;
  if (p.running) barEl.hidden = false;
  G('import-bar-fill').style.width = p.pct + '%';
  G('import-bar-progress').setAttribute('aria-valuenow', String(p.pct));
  importBarExpanded();
  G('import-bar-text').textContent = p.running
    ? `${p.done}/${p.total} (${fmtPct(p.pct, { sign: false, places: 0 })})`
    : importCounter(s);
}

/** The overlay while it is open (also in the second window or after minimizing). @param {ImportStatus} s
 * @param {ImportBarProgress} p */
function importBarOverlay(s, p) {
  if (!G('progress-overlay')?.classList.contains('open')) return;
  const { done, total } = p;
  G('prog-title-txt').textContent = tRaw('csv.import_title');
  setProgBar(p.pct);
  if (!p.running) {
    G('prog-footer').textContent = `${tRaw('csv.finished')} ${importCounter(s)}`;
    G('prog-set-name').textContent = '';
    return;
  }
  G('prog-footer').textContent = `${tRaw('csv.items_progress', { done, total })} (${importCounter(s)})`;
  const waiting = done === 0 ? tRaw('csv.waiting') : '';
  G('prog-set-name').textContent = s.current ? tRaw('csv.processing', { set: s.current, done, total }) : waiting;
}

/** The detail area. @param {ImportStatus} s @param {ImportBarProgress} p */
function importBarDetails(s, p) {
  const { done, total } = p;
  setHtml(
    G('import-bar-stats'),
    html`${Number(s.ok) || 0} ${ico('ok')} · ${Number(s.warn) || 0} ${ico('warning')} · ${Number(s.err) || 0} ${ico('error')}`,
  );
  const gpw = G('import-bar-prog-wrap');
  if (gpw && p.running) {
    G('import-bar-panel-fill').style.width = p.pct + '%';
    G('import-bar-panel-footer').textContent =
      `${tRaw('csv.items_progress', { done, total })} (${fmtPct(p.pct, { sign: false, places: 0 })})`;
    if (s.current) G('import-bar-panel-set').textContent = tRaw('csv.processing', { set: s.current, done, total });
  }
  G('import-bar-stats').textContent = [
    `${s.ok || 0} ok`,
    tRaw('csv.warnings_n', { n: s.warn || 0 }),
    tRaw('csv.errors_n', { n: s.err || 0 }),
  ].join(' · ');
}

/** Import finished: only hide the header bar, never close the overlay by itself — the user may still be
 * reading the results. @param {ImportStatus} s */
function importBarFinished(s) {
  rememberLastImport(s);
  setTimeout(() => {
    G('global-import-bar').hidden = true;
    G('import-detail-panel').classList.remove('open');
  }, 5000);
  showImportCompletion();
  emit('setsChanged');
  importBarStop();
}

/** @param {ImportStatus | null | undefined} s */
function importBarApplyStatus(s) {
  if (!s?.success || !s.status) {
    importBarStop();
    return;
  }
  const done = s.done || 0;
  const total = s.total || 0;
  const p = {
    running: s.status === 'running' || s.status === 'pending',
    done,
    total,
    pct: total > 0 ? Math.round((done / total) * 100) : 0,
  };
  importBarHeader(s, p);
  importBarOverlay(s, p);
  importBarDetails(s, p);
  // Append new log lines — only if the CSV polling loop does not already write them (_csvPollActive = true
  // means: this window started the import, the loop writes the log)
  if (!progressState.csvPollActive && s.results && s.results.length > progressState.importBarLastCount) {
    s.results.slice(progressState.importBarLastCount).forEach(r => {
      const row = logRow(r);
      if (row) importBarAddLog(row.text, row.kind);
    });
  }
  if (s.results) progressState.importBarLastCount = s.results.length;
  if (!p.running) importBarFinished(s);
}

// Polling fallback: fetch the status once and render it.
async function importBarPoll() {
  try {
    const s = await apiData('GET', '/v2/sets/import/csv/status');
    if (s) importBarApplyStatus(s);
  } catch (_) {}
}

/** The header button says whether the progress dialog it controls is open. */
function importBarExpanded() {
  G('import-bar-button')?.setAttribute('aria-expanded', String(!!G('progress-overlay')?.classList.contains('open')));
}

function importBarToggle() {
  if (!loggedInAccount) return;
  const overlay = G('progress-overlay');
  if (overlay?.classList.contains('open')) {
    // Already open — minimize back to header bar
    hideProgress();
  } else if (overlay) {
    // Opening from header bar click — initialize overlay in CSV mode so importBarPoll() can write into it (needed
    // if this is a second browser window)
    if (!progressState.csvPollActive) {
      showProgress(tRaw('csv.import_title'), true);
      // Immediately fill with whatever importBarPoll already knows
      importBarPoll();
    } else {
      // This window already runs the import loop — only show it again
      overlay.classList.add('open');
    }
  }
  importBarExpanded();
}

/**
 * @param {string} text
 * @param {'ok' | 'warn' | 'er'} kind
 */
function importBarAddLog(text, kind) {
  // Write into the overlay's CSV log AND into the detail log
  for (const logId of ['csv-log', 'import-bar-log']) {
    const log = G(logId);
    if (!log) continue;
    log.appendChild(csvLogLine(text, kind));
    log.scrollTop = log.scrollHeight;
  }
}

// Starts the live monitoring: preferably SSE, with automatic fallback to polling if the browser cannot do
// EventSource or the stream fails.
export function importBarStart() {
  if (progressState.importBarSse || progressState.importBarTimer) return; // already running
  progressState.importBarLastCount = 0;
  G('import-bar-log').replaceChildren();
  G('global-import-bar').hidden = false;
  G('import-bar-text').textContent = tRaw('csv.running_text');
  G('import-bar-fill').style.width = '0%';
  G('import-bar-progress').setAttribute('aria-valuenow', '0');

  // No token in the address: with withCredentials EventSource sends the session cookie, and a ?token=
  // would appear in the proxy log and in the history.
  const s = stream(`/v2/sets/import/csv/stream?language=${encodeURIComponent(LANG)}`, {
    event: importBarApplyStatus,
    // Connection lost/rejected → fall back to polling as long as no fallback is running yet.
    error: () => {
      if (progressState.importBarSse === s) progressState.importBarSse = null;
      if (!progressState.importBarTimer) {
        progressState.importBarTimer = setInterval(importBarPoll, 1500);
        importBarPoll();
      }
    },
  });
  if (s) {
    progressState.importBarSse = s;
    return;
  }
  // No EventSource available → polling
  progressState.importBarTimer = setInterval(importBarPoll, 1500);
  importBarPoll();
}

function importBarStop() {
  if (progressState.importBarSse) {
    progressState.importBarSse.close();
    progressState.importBarSse = null;
  }
  if (progressState.importBarTimer) {
    clearInterval(progressState.importBarTimer);
    progressState.importBarTimer = null;
  }
}

/** A running import found by polling takes over the bar; the poll ends.
 * @param {ImportStatus} s */
function foundImport(s) {
  rememberLastImport(s);
  if (!s.success || (s.status !== 'running' && s.status !== 'pending')) return;
  clearInterval(progressState.importBarCheckTimer);
  progressState.importBarCheckTimer = null;
  importBarStart();
}

// Start polling on load (finds an import from any window)
export async function importBarCheckOnLoad() {
  if (progressState.importBarCheckTimer) return;
  let failures = 0;

  // After several failures keep retrying more slowly instead of running against a wall in a three-second tick.
  const notJson = (/** @type {number} */ status) => {
    if (++failures === 3)
      console.warn('[importBarCheck] response is not JSON (status ' + status + ') — polling paused');
    if (failures >= 3 && progressState.importBarCheckTimer) {
      clearInterval(progressState.importBarCheckTimer);
      progressState.importBarCheckTimer = setInterval(doCheck, 30000);
    }
  };
  async function doCheck() {
    if (progressState.importBarTimer || progressState.importBarSse) {
      clearInterval(progressState.importBarCheckTimer);
      progressState.importBarCheckTimer = null;
      return;
    }
    // Without login there is nothing to check; in a hidden tab every query counted against the budget.
    if (!loggedInAccount || document.hidden) return;
    try {
      const r = await apiRaw('GET', '/v2/sets/import/csv/status');

      // Check before parsing: a proxy in front answers a restart with an HTML page, which is no app error.
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !ct.includes('application/json')) {
        notJson(r.status);
        return;
      }
      failures = 0;
      foundImport(await r.json());
    } catch {
      if (++failures === 3) console.warn('[importBarCheck] unreachable — polling slowed down');
    }
  }
  doCheck();
  // Every 10 s: an import from another window appears somewhat later, the own one starts the bar itself.
  progressState.importBarCheckTimer = setInterval(doCheck, 10000);
}

const LAST_IMPORT_MS = 24 * 3600_000;

/**
 * An entry in the import menu leads back to the result list after reloading; the server keeps it in
 * import_stand, only the way there was missing.
 * @param {ImportStatus | null | undefined} s
 */
function rememberLastImport(s) {
  const done = !!s?.success && (s.status === 'done' || s.status === 'cancelled') && (s.results?.length ?? 0) > 0;
  const alter = s?.finished_at ? Date.now() - Date.parse(String(s.finished_at)) : Infinity;
  progressState.lastImport = done && alter < LAST_IMPORT_MS ? /** @type {ImportStatus} */ (s) : null;
  const button = /** @type {HTMLButtonElement | null} */ (document.getElementById('last-import'));
  if (!button) return;
  button.hidden = !progressState.lastImport;
  if (progressState.lastImport)
    G('last-import-text').textContent = tRaw('csv.last_import', { counter: importCounter(progressState.lastImport) });
}

/** Opens the progress dialog with the stored result. */
function showLastImport() {
  const s = progressState.lastImport;
  if (!s) return;
  const menu = document.querySelector('#tab-gallery details.import-menu');
  if (menu instanceof HTMLDetailsElement) menu.open = false;
  showProgress(tRaw('csv.import_title'), true);
  setProgBar(100);
  for (const r of s.results || []) {
    const row = logRow(r);
    if (row) addCsvLog(row.text, row.kind);
  }
  G('prog-footer').textContent = `${tRaw('csv.rows_read', { n: s.total ?? 0 })} · ${importCounter(s)}`;
  showImportCompletion(s);
}

/** "✓ 3 übernommen · ⚠ 1 Warnung · ✕ 2 Fehler" above the list: the result at a glance, the lines below.
 * @param {ImportStatus} s */
function showImportSummary(s) {
  const part = (/** @type {string} */ icon, /** @type {string} */ kind, /** @type {string} */ text) =>
    html`<span class="csv-summary-${kind}">${ico(icon)}${text}</span>`;
  const parts = [
    part('ok', 'ok', tRaw('csv.summary_ok', { n: s.ok ?? 0 })),
    ...(s.warn ? [part('warning', 'warn', tRaw('csv.warnings_n', { n: s.warn }))] : []),
    ...(s.err ? [part('error', 'er', tRaw('csv.errors_n', { n: s.err }))] : []),
  ];
  const box = G('csv-summary');
  setHtml(box, html`${parts.map((p, i) => (i ? html` · ${p}` : p))}`);
  box.hidden = false;
  // Something was booked: it can be taken back as long as the server keeps the run (24 h).
  G('btn-undo-import').hidden = !(s.results || []).some(r => r.success);
}

/** Finished: "close" instead of "minimize" — a finished import does not keep running in the background; the
 * title no longer shows the turning arrows of a running job. With the set import's state, its summary.
 * @param {ImportStatus} [s] */
export function showImportCompletion(s) {
  setHtml(G('prog-title-icon'), ico('ok'));
  if (s) showImportSummary(s);
  const close = G('btn-close-import');
  if (close) close.hidden = false;
  const small = /** @type {HTMLElement | null} */ (document.querySelector('#progress-overlay .prog-minimize'));
  // The end hides "cancel" and "minimize"; whoever stood on one would otherwise fall out of the modal dialog onto <body>.
  const active = document.activeElement;
  if (active === small || active === G('btn-cancel-import') || !G('progress-overlay')?.contains(active)) close?.focus();
  if (small) small.hidden = true;
}
/**
 * Sets the bar to "nothing running". A function instead of lines at logout: whoever resets from outside
 * would otherwise have to know the internals of this file and keep every new variable in mind.
 */
// The login mask is back: no bar of the previous session stays, and no poll for it keeps running.
subscribe('loggedOut', () => resetImportBar());

function resetImportBar() {
  const bar = G('global-import-bar');
  if (bar) bar.hidden = true;
  importBarStop();
  if (progressState.importBarCheckTimer) {
    clearInterval(progressState.importBarCheckTimer);
    progressState.importBarCheckTimer = null;
  }
  progressState.importBarLastCount = 0;
  const log = G('import-bar-log');
  if (log) log.replaceChildren();
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
// The handler belongs to the module that implements it.
function closeImportProgress() {
  hideProgress();
  const b = G('btn-close-import');
  if (b) b.hidden = true;
}

registerActions({
  closeImportProgress,
  importBarToggle,
  hideProgress,
  showLastImport,
});

// ── PROGRESS OVERLAY ─────────────────────────────────
/**
 * @param {string} title
 * @param {boolean} csvMode
 */
export function showProgress(title, csvMode) {
  G('prog-title-txt').textContent = title;
  setProgBar(0);
  G('prog-footer').textContent = tRaw('common.please_wait');
  G('prog-set-name').textContent = '';
  G('csv-log').hidden = !csvMode;
  G('csv-log').replaceChildren();
  setHtml(G('prog-title-icon'), ico('refresh'));
  G('csv-summary').hidden = true;
  G('btn-undo-import').hidden = true;
  G('prog-steps').hidden = csvMode;
  // The background hint only applies to capturing a single set. In the CSV import the step list is
  // hidden anyway, there the log (`csv-log`) shows a real result per row.
  if (G('prog-hint')) G('prog-hint').hidden = csvMode;
  ['ps-meta', 'ps-image'].forEach(id => {
    const el = G(id);
    el.classList.remove('active', 'done', 'err');
  });
  G('progress-overlay').classList.add('open');
  // Reset buttons for new import
  G('btn-cancel-import').hidden = true;
  const btnClose = G('btn-close-import');
  if (btnClose) btnClose.hidden = true;
  const small = /** @type {HTMLElement | null} */ (document.querySelector('#progress-overlay .prog-minimize'));
  if (small) small.hidden = false;
}

export function hideProgress() {
  G('progress-overlay').classList.remove('open');
  G('prog-steps').hidden = false;
  // When minimizing, show the header bar if an import is running
  if ((progressState.importBarTimer || progressState.importBarSse) && loggedInAccount) {
    G('global-import-bar').hidden = false;
  }
  importBarExpanded();
}

/** Is the CSV import running from this window (then its loop shows the log)? */
export function csvPollActive() {
  return progressState.csvPollActive;
}
/** @param {boolean} v */
export function setCsvPollActive(v) {
  progressState.csvPollActive = v;
}

function cancelImport() {
  progressState.csvPollActive = false;
  abortStream();
  api('POST', '/v2/sets/import/csv/cancel');
  G('btn-cancel-import').hidden = true;
  hideProgress();
  toast(tRaw('csv.cancelled'), 'info');
  emit('setsChanged');
}

G('btn-cancel-import').onclick = cancelImport;
