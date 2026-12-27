// The parts of the progress overlay that only draw: step marks, the bar, the log lines and the
// counter of an import. progress.js decides when the overlay shows.
import { byId, ico, setHtml } from './dom.js';
import { html } from '../core/escaping.js';
import { tText } from '../../i18n.js';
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
    ...(s.warn ? [tText(warnKey, { n: s.warn })] : []),
    ...(s.err ? [tText('csv.errors_n', { n: s.err })] : []),
  ].join(', ');
}

/** A known set gets another copy; "updated" concealed that. @param {ImportResult} r */
function bookedAs(r) {
  if (r.action === 'added') return tText('common.added');
  return r.quantity ? tText('csv.log_more', { n: r.quantity }) : tText('common.updated');
}

/**
 * null for a line without a set number, which would otherwise read "undefined – updated".
 * @param {ImportResult | null | undefined} r
 * @param {string} [warnExtra]
 */
export function logRow(r, warnExtra = '') {
  if (!r?.set_number && !r?.row) return null;
  // With the line number one finds the spot in the file; a line without a set number otherwise has no name.
  const place = (r.row ? tText('csv.row', { n: r.row }) + (r.set_number ? ' · ' : '') : '') + (r.set_number || '');
  if (r.success) {
    const booked = bookedAs(r);
    // Booked, but unknown to the catalog: yellow instead of green, otherwise a typo would look like a success.
    if (r.catalog_pending)
      return {
        ok: false,
        kind: /** @type {const} */ ('warn'),
        text: place + ' – ' + booked + ' — ' + tText('csv.log_unknown'),
      };
    return { ok: true, kind: /** @type {const} */ ('ok'), text: place + ' – ' + booked };
  }
  // `warnExtra` comes from the caller: a note means "timeout" in the CSV import but "no Rebrickable number"
  // in the wanted list import.
  if (r.isWarning) {
    return {
      ok: false,
      kind: /** @type {const} */ ('warn'),
      text: place + ': ' + (r.error || '') + (warnExtra ? ' (' + warnExtra + ')' : ''),
    };
  }
  return { ok: false, kind: /** @type {const} */ ('er'), text: place + ': ' + (r.error || tText('settings.error')) };
}

// `extra` is gone with the parts/part image steps that had a `.step-count` field.
/**
 * @param {string} stepId
 * @param {string} state
 */
function setStep(stepId, state) {
  const el = byId('ps-' + stepId);
  if (!el) return;
  el.classList.remove('active', 'done', 'err');
  el.classList.add(state);
}

/**
 * @param {number} pct
 */
export function setProgBar(pct) {
  const value = Math.max(0, Math.min(100, pct));
  byId('prog-bar').style.width = value + '%';
  byId('prog-bar-wrap')?.setAttribute('aria-valuenow', String(Math.round(value)));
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
  setHtml(line, html`${ico(icon)}<span class="vh">${tText(prefix)}: </span><span>${text}</span>`);
  return line;
}

/**
 * @param {string} text
 * @param {'ok' | 'warn' | 'er'} kind
 */
export function addCsvLog(text, kind) {
  const d = byId('csv-log');
  d.appendChild(csvLogLine(text, kind));
  d.scrollTop = d.scrollHeight;
}

/** An event of the stream when capturing; `step` says which fields it carries.
 * @typedef {{ step?: string, set?: string, set_number?: string, action?: string, error?: string, [field: string]: unknown }} SseEvent */

// SSE events when adding a set: only data and image are waited for; the rest runs in the background.
/**
 * @param {SseEvent} ev
 * @param {string} singleSetName
 */
export function handleSseEvent(ev, singleSetName) {
  switch (ev.step) {
    case 'meta':
      setStep('meta', 'active');
      setProgBar(10);
      byId('prog-set-name').textContent = ev.set || singleSetName || '';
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
      byId('prog-footer').textContent =
        `${ev.action === 'added' ? tText('common.added_cap') : tText('common.updated_cap')}: ${ev.set_number ?? ''}`;
      break;
    case 'error':
      byId('prog-footer').textContent = String(ev.error ?? '');
      break;
  }
}
