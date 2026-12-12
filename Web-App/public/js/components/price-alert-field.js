// The price alert field in a detail dialog (set, wanted entry): threshold, above/below, saved
// while typing; and the alerts that fired since the last visit.
import { stored } from '../core/storage.js';
import { registerActions } from '../core/registry.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { G } from '../generic/dom.js';
import { amountForField, fmtN, readAmount } from '../generic/format.js';
import { reportAtField, toast, showError } from '../generic/messages.js';
import { fieldError } from '../generic/form.js';
import { accountCurrency, loggedInAccount } from '../core/state.js';
import { tRaw } from '../../i18n.js';
import { viewState } from '../core/view-state.js';

const priceAlertFieldState = viewState(() => ({
  /**
   * Which alert block is meant: 'm' (set) or 'mk-m' (wishlist item). A module variable instead of a parameter,
   * because the dispatcher only passes the set number; only one dialog is ever open anyway.
   */
  alertField: 'm',
  /**
   * @type {ReturnType<typeof setTimeout> | null}
   */
  alertRest: null,
}));

/**
 * @param {string} prefix
 */
export function setAlertField(prefix) {
  priceAlertFieldState.alertField = prefix === 'mk-m' ? 'mk-m' : 'm';
}

const alertId = (/** @type {string} */ part) => `${priceAlertFieldState.alertField}-alert-${part}`;

/**
 * The alert block — formulated ONCE, used by both dialogs.
 *
 * The wishlist item detail shows the same alert: it is the same entry in price_alerts, with the same key.
 * A second form for it would be the next place where a rule is only updated on one of the two paths
 * — that has already happened several times in this tree.
 * @param {string} sn
 * @param {string} [state] condition of the inventory: a used set is mostly looked for used.
 */
export function alertBlock(sn, prefix = 'm', state = 'N') {
  const p = prefix === 'mk-m' ? 'mk-m' : 'm';
  // The look is in styles.css under .alert-field, not here: the fixed height in the style attribute cut the
  // chosen entry down to six pixels (measured in the browser, reasoning there).
  return html`
      <select id="${p}-alert-cond" class="alert-field" aria-label="${tRaw('detail.alert')}: ${tRaw('common.condition')}" data-change="toggleAlertState" data-arg="${sn}">
        <option value="N"${state !== 'U' ? ' selected' : ''}>${tRaw('common.condition_new')}</option>
        <option value="U"${state === 'U' ? ' selected' : ''}>${tRaw('common.condition_used')}</option>
      </select>
      <select id="${p}-alert-dir" class="alert-field" aria-label="${tRaw('detail.alert')}" data-change="saveAlert" data-arg="${sn}">
        <option value="below">${tRaw('detail.alert_below')}</option>
        <option value="above">${tRaw('detail.alert_above')}</option>
      </select>
      <label class="alert-price" for="${p}-alert-val"><span class="alert-price-title">${tRaw('detail.alert_price_ph')}</span>
      <input inputmode="decimal" type="text" autocomplete="off" id="${p}-alert-val" class="alert-field" aria-label="${tRaw('detail.alert_price')} (${accountCurrency})"
             data-input="alertTyped" data-arg="${sn}"
             data-change="saveAlert" /></label><span class="alert-currency" aria-hidden="true">${accountCurrency}</span>
      <span id="${p}-alert-state" class="alert-status"></span>
      <button type="button" class="close-view" data-click="viewFromDialog" data-arg="alerts">${tRaw('detail.all_alerts')}</button>
    `;
}

/**
 * Which condition the alert applies to: new and used are often far apart, and whoever looks for used
 * should be able to wait for that. The server has the condition in the key.
 */
function alertState() {
  return G(alertId('cond'))?.value === 'U' ? 'U' : 'N';
}

/**
 * Load and show the price alert of the open set.
 * @param {string} sn
 */
export async function loadAlert(sn) {
  const d = await api('GET', `/v2/sets/${encodeURIComponent(sn)}/alert`);
  const dir = G(alertId('dir')),
    val = G(alertId('val'));
  if (!dir || !val) return;
  // If there is only an alert for the other condition, the selection is set to it: otherwise it would look as if it were missing.
  const all = d?.alerts || [];
  const choice = G(alertId('cond'));
  if (choice && all.length && !all.some(x => x.condition === alertState()))
    choice.value = all[0]?.condition === 'U' ? 'U' : 'N';
  const a = all.find(x => x.condition === alertState());
  dir.value = a?.direction || 'below';
  val.value = a ? amountForField(a.threshold) : '';
  showAlertMarker(a);
}

/**
 * Only update the flag, never the input field: while typing, the server response would otherwise erase a
 * character just typed.
 * @param {import('../../../frontend-types/contract').PriceAlert | undefined} a
 */
function showAlertMarker(a) {
  const st = G(alertId('state'));
  if (!st) return;
  // The flag says whether a notification was already sent. Showing it is the difference between "the alert is set"
  // and "the alert has fired" — otherwise one wonders why no more mail comes.
  st.textContent = !a ? '' : a.triggered ? tRaw('detail.alert_fired') : tRaw('detail.alert_armed');
  st.className = a ? `alert-status alert-badge alert-badge-${a.triggered ? 'off' : 'on'}` : 'alert-status';
}

/**
 * Switching to the other condition only loads and does not save: a change is a question, not an input.
 * A running quiet period is dropped, so that the old threshold does not end up at the new condition.
 * @param {string} sn
 */
export function toggleAlertState(sn) {
  clearTimeout(priceAlertFieldState.alertRest);
  priceAlertFieldState.alertRest = null;
  return loadAlert(sn);
}

/**
 * How long it must be quiet before saving while typing.
 *
 * The same number as in the app (Alarmeingabe.RUHE_MS) — if the two drift apart, the same
 * field behaves differently in two places without anyone noticing.
 */
const ALERT_REST = 800;

/**
 * Save while typing, debounced: whoever types and closes the window without clicking elsewhere lost
 * the input. The values are now copied, because the field may already be gone when the quiet period ends.
 * @param {string} sn
 */
export function alertTyped(sn) {
  const dir = G(alertId('dir')),
    val = G(alertId('val'));
  if (!dir || !val) return;
  const direction = dir.value,
    raw = String(val.value || '').trim();
  clearTimeout(priceAlertFieldState.alertRest);
  priceAlertFieldState.alertRest = setTimeout(() => {
    priceAlertFieldState.alertRest = null;
    sendAlert(sn, direction, raw);
  }, ALERT_REST);
}

/**
 * Save or delete the price alert — IMMEDIATELY.
 *
 * For the direction: it is chosen, not typed, and a quiet period on a single choice would only be a
 * delay without gain. A still running quiet period is discarded, so that the old
 * direction does not follow shortly afterwards.
 * @param {string} sn
 */
export function saveAlert(sn) {
  const dir = G(alertId('dir')),
    val = G(alertId('val'));
  if (!dir || !val) return;
  clearTimeout(priceAlertFieldState.alertRest);
  priceAlertFieldState.alertRest = null;
  return sendAlert(sn, dir.value, String(val.value || '').trim());
}

/**
 * THE one path to the server. An empty field deletes the alert, not a threshold of 0: clearing the field is the
 * natural gesture. The quiet period prevents a threshold at 2 from arising on the way to "249".
 * @param {string} sn
 * @param {string} direction
 * @param {string} raw
 */
async function sendAlert(sn, direction, raw) {
  const number = readAmount(raw);
  // "abc" or "0" is not a wish to delete but a typo: the same message as on #/alarme.
  if (raw !== '' && !(number != null && number > 0)) {
    fieldError(alertId('val'), tRaw('alerts.new_price_missing'));
    return;
  }
  const remove = number == null;
  const cond = alertState();
  const d = remove
    ? await api('DELETE', `/v2/sets/${encodeURIComponent(sn)}/alert?condition=${cond}`)
    : await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, {
        direction: direction,
        threshold: number,
        condition: cond,
      });
  if (!d?.success) {
    showError(d);
    return;
  }
  // Only the flag, not the field — the reasoning is at showAlertMarker().
  showAlertMarker(remove ? undefined : (d.alert ?? undefined));
  // Saving happens without a button, so the confirmation must say what was saved and be in view: on the
  // phone the field may sit at the dialog's lower edge.
  const state = G(alertId('state'));
  reportAtField(
    state,
    remove
      ? tRaw('detail.alert_removed')
      : tRaw(direction === 'above' ? 'detail.alert_saved_above' : 'detail.alert_saved_below', {
          price: fmtN(number, accountCurrency),
        }),
  );
  state?.parentElement?.querySelector('.field-status')?.scrollIntoView?.({ block: 'nearest' });
}

/**
 * On opening, show which alerts have fired since the last visit — the counterpart to the app's hourly
 * query. The marker comes from the server (no own clock) and applies per account.
 */
export async function showOpenAlerts() {
  if (!loggedInAccount?.id) return;
  const key = 'bim_alert_seen_' + loggedInAccount.id;
  const mark = stored.get(key);
  const d = await api('GET', `/v2/alerts/pending${mark ? '?since=' + encodeURIComponent(mark) : ''}`).catch(() => null);
  // Without `now` no new marker — and without a new marker better save nothing at all than a wrong one.
  if (!d?.success || !d.now) return;
  stored.set(key, String(d.now));
  // First visit: only remember, report nothing. Otherwise a freshly logged-in account would be hit with thresholds
  // that were crossed weeks ago.
  if (!mark) return;
  const sub = tRaw('detail.alert_below'),
    via = tRaw('detail.alert_above');
  for (const a of d.alerts || []) {
    const direction = a.direction === 'below' ? sub : via;
    // Amounts as everywhere in the UI ("712,40 €"), in the alert's currency.
    const threshold = fmtN(a.threshold, a.currency_code);
    const txt =
      a.last_price == null
        ? `${a.set_number}: ${direction} ${threshold}`
        : `${a.set_number}: ${fmtN(a.last_price, a.currency_code)} (${direction} ${threshold})`;
    toast(txt, 'info');
  }
}

registerActions({ saveAlert, alertTyped, toggleAlertState });
