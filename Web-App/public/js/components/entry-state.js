import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { ico, byId, setHtml, queryAll } from '../generic/dom.js';
import { fmtDate, browserWritesDateHowApp, todayIso } from '../generic/format.js';

// What the set's purchase price dialog and the dialog of manual entries share: the same window (#acq-modal),
// the same household list and the same table building blocks.
/** @typedef {import('../../../frontend-types/contract').HouseholdMember} Account */

/** Whose acquisitions are in the dialog and where closing leads back to. */
export const acquisition = {
  /** @type {string | null} */ sn: null,
  /** @type {number | null} */ owner: null,
  /** @type {Account[]} */ members: [],
  /** Return from the dialog of a manual entry; null means "back to the set".
   * @type {(() => void) | null} */
  back: null,
};

/**
 * Redraw without losing focus: saving on leaving a field redraws the table
 * when Tab is already in the next field — the focus then fell onto <body>, and the keyboard was out.
 * @param {HTMLElement} target
 * @param {import('../core/escaping.js').Markup} markup
 */
export function setWithFocus(target, markup) {
  const fields = () => queryAll('input, select, button', target);
  const active = document.activeElement;
  const place = active instanceof HTMLElement ? fields().indexOf(active) : -1;
  setHtml(target, markup);
  if (place >= 0) fields()[place]?.focus({ preventScroll: true });
}

/**
 * YYYY-MM-DD in the local calendar for <input type="date">.
 * @param {string | null | undefined} v
 */
export function isoTag(v) {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime())
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : '';
}

/**
 * Date field with the date next to it in the UI language: the field itself shows the browser's form
 * ("06/01/2026"), not the app's. If the browser already writes like the app, the line is dropped.
 * @param {import('../core/escaping.js').SafeHtml} attrs  from html``
 * @param {string} iso
 * @param {string} textId
 */
export function dateField(attrs, iso, textId) {
  const text = browserWritesDateHowApp(iso) ? '' : fmtDate(iso, 'lang');
  return html`<span class="acq-date"><input class="acq-field" type="date" max="${todayIso()}" value="${iso}" aria-label="${tText('detail.added')}"
      ${text ? html`aria-describedby="${textId}"` : ''} ${attrs} />${text ? html`<span class="acq-date-text" id="${textId}">${text}</span>` : ''}</span>`;
}

/** Rows whose last change is saved; the marker survives redrawing. */
export const saved = new Set();
/** @param {number | string} id */
export function savedBrand(id) {
  return html`<span class="acq-ok" id="acq-ok-${id}" role="status"${saved.has(String(id)) ? '' : ' hidden'}>${ico('ok')}<span>${tText('settings.saved')}</span></span>`;
}
/** @param {number | string} id */
export function showSaved(id) {
  saved.add(String(id));
  const el = byId(`acq-ok-${id}`);
  if (el) el.hidden = false;
}
