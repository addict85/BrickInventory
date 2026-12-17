// The parts of the progress overlay that only draw: step marks, the bar, the log lines and the
// counter of an import. progress.js decides when the overlay shows.
import { G, ico, setHtml } from './dom.js';
import { html } from '../core/escaping.js';
import { tRaw } from '../../i18n.js';
/** @typedef {import('../components/progress.js').ImportResult} ImportResult */

// Renders an import status into the UI. The source (SSE or polling) does not matter.
/**
 * "2 ok, 1 error": number and word from one key, so that the singular is right ("1 Errors").
 * @param {{ ok?: number | null, warn?: number | null, err?: number | null }} s
 * @param {string} [warnKey] own label for the warnings
 */
export function importCounter(s, warnKey = 'csv.warnings_n') {
  return [
    `${s.ok || 0} ok`,
    ...(s.warn ? [tRaw(warnKey, { n: s.warn })] : []),
    ...(s.err ? [tRaw('csv.errors_n', { n: s.err })] : []),
  ].join(', ');
}

/**
 * A line for the import log, or null: a line without a set number says nothing (it appeared 322 times
 * as "undefined – updated"). One version for both logs, so that the guard is not missing in one
 * place.
 * @param {ImportResult | null | undefined} r
 * @param {string} [warnExtra]
 */
export function logRow(r, warnExtra = '') {
  if (!r?.set_number && !r?.row) return null;
  // With the line number one finds the spot in the file; a line without a set number otherwise has no name.
  const wo = (r.row ? tRaw('csv.row', { n: r.row }) + (r.set_number ? ' · ' : '') : '') + (r.set_number || '');
  if (r.success) {
    // A known set gets another copy; "updated" concealed that.
    const was =
      r.action === 'added'
        ? tRaw('common.added')
        : r.quantity
          ? tRaw('csv.log_more', { n: r.quantity })
          : tRaw('common.updated');
    // Booked, but unknown to the catalog: yellow instead of green, otherwise a typo would look like a success.
    if (r.catalog_pending)
      return {
        ok: false,
        kind: /** @type {const} */ ('warn'),
        text: wo + ' – ' + was + ' — ' + tRaw('csv.log_unknown'),
      };
    return { ok: true, kind: /** @type {const} */ ('ok'), text: wo + ' – ' + was };
  }
  // `warnExtra` only for the CSV import: there a note means
  // "timeout, will be retried". In the wanted list import it means "open, no
  // Rebrickable number" — the same sentence would simply be wrong there. The addition therefore comes from the caller and
  // not from here.
  if (r.isWarning) {
    return {
      ok: false,
      kind: /** @type {const} */ ('warn'),
      text: wo + ': ' + (r.error || '') + (warnExtra ? ' (' + warnExtra + ')' : ''),
    };
  }
  return { ok: false, kind: /** @type {const} */ ('er'), text: wo + ': ' + (r.error || tRaw('settings.error')) };
}

// `extra` was dropped: it wrote into a `.step-count` field that only the
// removed parts/part image steps had. Without these steps there is no element left it
// could have written into.
/**
 * @param {string} stepId
 * @param {string} state
 */
function setStep(stepId, state) {
  const el = G('ps-' + stepId);
  if (!el) return;
  el.classList.remove('active', 'done', 'err');
  el.classList.add(state);
}

/**
 * @param {number} pct
 */
export function setProgBar(pct) {
  const value = Math.max(0, Math.min(100, pct));
  G('prog-bar').style.width = value + '%';
  G('prog-bar-wrap')?.setAttribute('aria-valuenow', String(Math.round(value)));
}

/** Icon and spoken prefix per kind: colour alone does not tell success from failure (WCAG 1.4.1). */
const LOG_MARK = {
  ok: ['ok', 'csv.log_prefix_ok'],
  warn: ['warning', 'csv.log_prefix_warn'],
  er: ['error', 'csv.log_prefix_error'],
};

/**
 * One line of an import log.
 * @param {string} text
 * @param {'ok' | 'warn' | 'er'} kind
 */
export function csvLogLine(text, kind) {
  const line = document.createElement('div');
  line.className = 'csv-log-line ' + kind;
  line.setAttribute('role', 'listitem');
  const [icon, prefix] = LOG_MARK[kind];
  setHtml(line, html`${ico(icon)}<span class="vh">${tRaw(prefix)}: </span><span>${text}</span>`);
  return line;
}

/**
 * @param {string} text
 * @param {'ok' | 'warn' | 'er'} kind
 */
export function addCsvLog(text, kind) {
  const d = G('csv-log');
  d.appendChild(csvLogLine(text, kind));
  d.scrollTop = d.scrollHeight;
}

/** An event of the stream when capturing; `step` says which fields it carries.
 * @typedef {{ step?: string, set?: string, set_number?: string, action?: string, error?: string, [field: string]: unknown }} SseEvent */

// SSE events when capturing a set. Only set data and image are waited for; instructions, parts and
// price run in the background afterwards, and a bar for work nobody is waiting for would be a
// claim.
/**
 * @param {SseEvent} ev
 * @param {string} singleSetName
 */
export function handleSseEvent(ev, singleSetName) {
  switch (ev.step) {
    case 'meta':
      setStep('meta', 'active');
      setProgBar(10);
      G('prog-set-name').textContent = ev.set || singleSetName || '';
      break;
    case 'image':
      setStep('meta', 'done');
      setStep('image', 'active');
      setProgBar(35);
      break;
    case 'done_meta':
      setStep('image', 'done');
      setProgBar(90);
      break;
    case 'done':
      setProgBar(100);
      G('prog-footer').textContent =
        `${ev.action === 'added' ? tRaw('common.added_cap') : tRaw('common.updated_cap')}: ${ev.set_number ?? ''}`;
      break;
    case 'error':
      G('prog-footer').textContent = String(ev.error ?? '');
      break;
  }
}
