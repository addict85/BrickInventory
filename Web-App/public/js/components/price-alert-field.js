// The price alert field in a detail dialog, saved while typing, and the alerts fired since the last visit.
import { stored } from '../core/storage.js';
import { registerActions } from '../core/registry.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { byId } from '../generic/dom.js';
import { amountForField, fmtN, readAmount } from '../generic/format.js';
import { reportAtField, toast, showError } from '../generic/messages.js';
import { fieldError } from '../generic/form.js';
import { accountCurrency, loggedInAccount } from '../core/state.js';
import { tText } from '../../i18n.js';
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
  /** The alert as the server last confirmed it: emptying the field deletes it, the undo writes it back.
   * @type {{ direction: string, threshold: number, condition: string } | null} */
  saved: null,
}));

/**
 * @param {string} prefix
 */
export function setAlertField(prefix) {
  priceAlertFieldState.alertField = prefix === 'mk-m' ? 'mk-m' : 'm';
}

const alertId = (/** @type {string} */ part) => `${priceAlertFieldState.alertField}-alert-${part}`;

/**
 * One alert block for both dialogs: the wishlist detail edits the same price_alerts entry, and a second
 * form would be another place for a rule to drift.
 * @param {string} sn
 * @param {string} [state] condition of the inventory: a used set is mostly looked for used
 */
export function alertBlock(sn, prefix = 'm', state = 'N') {
  const p = prefix === 'mk-m' ? 'mk-m' : 'm';
  // The look is in styles.css (.alert-field): a fixed height here cut the chosen entry to six pixels.
  return html`
      <select id="${p}-alert-cond" class="alert-field" aria-label="${tText('detail.alert')}: ${tText('common.condition')}" data-change="toggleAlertState" data-arg="${sn}">
        <option value="N"${state !== 'U' ? ' selected' : ''}>${tText('common.condition_new')}</option>
        <option value="U"${state === 'U' ? ' selected' : ''}>${tText('common.condition_used')}</option>
      </select>
      <select id="${p}-alert-dir" class="alert-field" aria-label="${tText('detail.alert')}" data-change="saveAlert" data-arg="${sn}">
        <option value="below">${tText('detail.alert_below')}</option>
        <option value="above">${tText('detail.alert_above')}</option>
      </select>
      <label class="alert-price" for="${p}-alert-val"><span class="alert-price-title">${tText('detail.alert_price_ph')}</span>
      <input inputmode="decimal" type="text" autocomplete="off" id="${p}-alert-val" class="alert-field" aria-label="${tText('detail.alert_price')} (${accountCurrency})"
             data-input="alertTyped" data-arg="${sn}"
             data-change="saveAlert" /></label><span class="alert-currency" aria-hidden="true">${accountCurrency}</span>
      <span id="${p}-alert-state" class="alert-status"></span>
      <button type="button" class="close-view" data-click="viewFromDialog" data-arg="alerts">${tText('detail.all_alerts')}</button>
    `;
}

/**
 * Which condition the alert applies to: new and used are often far apart, and whoever looks for used
 * should be able to wait for that. The server has the condition in the key.
 */
function alertState() {
  return byId(alertId('cond'))?.value === 'U' ? 'U' : 'N';
}

/**
 * Load and show the price alert of the open set.
 * @param {string} sn
 */
export async function loadAlert(sn) {
  const d = await api('GET', `/v2/sets/${encodeURIComponent(sn)}/alert`);
  const dir = byId(alertId('dir')),
    val = byId(alertId('val'));
  if (!dir || !val) return;
  // If there is only an alert for the other condition, the selection is set to it: otherwise it would look as if it were missing.
  const all = d?.alerts || [];
  const choice = byId(alertId('cond'));
  if (choice && all.length && !all.some(x => x.condition === alertState()))
    choice.value = all[0]?.condition === 'U' ? 'U' : 'N';
  const a = all.find(x => x.condition === alertState());
  dir.value = a?.direction || 'below';
  val.value = a ? amountForField(a.threshold) : '';
  priceAlertFieldState.saved = a ? { direction: a.direction, threshold: a.threshold, condition: alertState() } : null;
  showAlertMarker(a);
}

/**
 * Only update the flag, never the input field: while typing, the server response would otherwise erase a
 * character just typed.
 * @param {import('../../../frontend-types/contract').PriceAlert | undefined} a
 */
function showAlertMarker(a) {
  const st = byId(alertId('state'));
  if (!st) return;
  // Whether a notification went out: "set" versus "fired", or one wonders why no more mail comes.
  st.textContent = !a ? '' : a.triggered ? tText('detail.alert_fired') : tText('detail.alert_armed');
  st.className = a ? `alert-status alert-badge alert-badge-${a.triggered ? 'off' : 'on'}` : 'alert-status';
}

/**
 * Switching to the other condition only loads and does not save: a change is a question, not an input.
 * A running quiet period is dropped, so that the old threshold does not end up at the new condition.
 * @param {string} sn
 */
function toggleAlertState(sn) {
  clearTimeout(priceAlertFieldState.alertRest);
  priceAlertFieldState.alertRest = null;
  return loadAlert(sn);
}

/** The same as AlarmInput.QUIET_MS in the app, so the field behaves the same in both. */
const ALERT_REST = 800;

/**
 * Save while typing, debounced: whoever types and closes the window without clicking elsewhere lost
 * the input. The values are now copied, because the field may already be gone when the quiet period ends.
 * @param {string} sn
 */
function alertTyped(sn) {
  const dir = byId(alertId('dir')),
    val = byId(alertId('val'));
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
 * The direction is chosen, not typed, so it saves at once; a running quiet period is dropped so the old
 * direction does not follow.
 * @param {string} sn
 */
function saveAlert(sn) {
  const dir = byId(alertId('dir')),
    val = byId(alertId('val'));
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
    fieldError(alertId('val'), tText('alerts.new_price_missing'));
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
  const before = priceAlertFieldState.saved;
  priceAlertFieldState.saved = remove ? null : { direction, threshold: number, condition: cond };
  if (remove && before) offerAlertUndo(sn, before);
  // Saved without a button, so the confirmation says what and stays in view at the dialog's lower edge.
  const state = byId(alertId('state'));
  reportAtField(
    state,
    remove
      ? tText('detail.alert_removed')
      : tText(direction === 'above' ? 'detail.alert_saved_above' : 'detail.alert_saved_below', {
          price: fmtN(number, accountCurrency),
        }),
  );
  state?.parentElement?.querySelector('.field-status')?.scrollIntoView?.({ block: 'nearest' });
}

/**
 * Clearing the field is quick and easy to do by mistake; the threshold comes back with one tap.
 * @param {string} sn @param {{ direction: string, threshold: number, condition: string }} before
 */
function offerAlertUndo(sn, before) {
  toast(tText('detail.alert_removed'), 'success', {
    text: tText('trash.undo'),
    undo: true,
    stays: true,
    fn: async () => {
      const r = await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, before);
      if (!r?.success) {
        showError(r);
        return;
      }
      toast(tText('trash.restored'), 'success');
      // Only into the field of the same set: another dialog may be open by now.
      if (byId(alertId('val'))?.dataset.arg === sn) await loadAlert(sn);
    },
  });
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
  // The first visit only remembers, or a new login gets thresholds crossed weeks ago.
  if (!mark) return;
  const sub = tText('detail.alert_below'),
    via = tText('detail.alert_above');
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
