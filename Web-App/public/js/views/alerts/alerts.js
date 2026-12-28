// Its own part (main.js): the page's markup first, so the fields exist when this module runs.
import './markup.js';
import { genuine, registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { fmtN, readAmount, amountForField } from '../../generic/format.js';
import { fieldError } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { uploadCsv } from '../../components/csv-upload.js';
import { deleteRestorable } from '../../components/deletion.js';
import { attachSetSuggest } from '../../components/set-suggest.js';
import { alertAccessText } from '../../components/alert-access.js';
import { html } from '../../core/escaping.js';
import { registerView } from '../../core/view-hooks.js';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
// Settings, price alerts section: overview, change threshold, delete, CSV import.

/** A price alert created directly from the overview, without going via the set. */
async function createAlert() {
  const raw = String(byId('alert-new-set')?.value || '').trim();
  const sn = /^\d+$/.test(raw) ? raw + '-1' : raw;
  const threshold = readAmount(byId('alert-new-price')?.value);
  if (!sn) {
    fieldError('alert-new-set', tText('alerts.new_set_missing'));
    return;
  }
  if (!(Number(threshold) > 0)) {
    fieldError('alert-new-price', tText('alerts.new_price_missing'));
    return;
  }
  const d = await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, {
    direction: byId('alert-new-direction').value,
    threshold,
    condition: byId('alert-new-state').value,
  });
  if (!d?.success) {
    showError(d);
    return;
  }
  byId('alert-new-set').value = '';
  byId('alert-new-price').value = '';
  toast(tText('alerts.new_ok', { set: sn }), 'success');
  await loadAlertOverview();
}

/** Without BrickLink access no market price arrives and no alert can fire: the way out stands where the
 * fields for a new one were. @param {boolean} access */
function showAccess(access) {
  byId('alert-new-fields').hidden = !access;
  const note = byId('alert-no-access');
  note.hidden = access;
  if (!access) setHtml(note, alertAccessText());
}

/** @param {NonNullable<import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/alerts'>['alerts']>[number]} a
 * @param {boolean} access whether market prices can arrive at all */
function alertRow(a, access) {
  const condition = a.condition === 'U' ? tText('common.condition_used') : tText('common.condition_new');
  const direction = a.direction === 'below' ? tText('alerts.below') : tText('alerts.above');
  // The key is (set, condition) — both are needed, otherwise changing one hits the wrong one of a
  // set's two possible alerts.
  const key = `${a.set_number}|${a.condition}`;
  const last = a.last_price == null ? '' : t('alerts.last', { price: fmtN(a.last_price, a.currency_code) });
  // Never by color alone (red-green blindness): word, shape and symbol each carry the state.
  const badge = a.triggered
    ? html`<span class="alert-badge alert-badge-off">${tText('alerts.fired')}</span>`
    : access
      ? html`<span class="alert-badge alert-badge-on">${tText('alerts.armed')}</span>`
      : html`<span class="alert-badge alert-badge-off">${tText('alerts.waiting')}</span>`;
  // The catalog image is all a set one does not own has, which is why it is in the response.
  const imageSource = a.image_local || a.image_url || a.set_img_url || '';
  const image = imageSource
    ? imageTag({ src: imgUrl(thumbUrl(imageSource) || imageSource, true), alt: '', class: 'image-38', ph: 'set' })
    : html`<span class="image-ph image-38" aria-hidden="true">${placeholderContent('set')}</span>`;
  // The row opens the detail only for owned sets; field and delete button have their own data-click.
  const opens = a.owns ? html` class="cursor-pointer" data-click="openModal" data-arg="${a.set_number}"` : '';
  return html`<div class="alert-item"${opens}>
  ${image}
  <div class="alert-item-text">
    <div><strong>${a.name || a.set_number}</strong></div>
    <div class="alert-item-sub">${a.name ? html`${a.set_number}${' · '}` : ''}${condition}</div>
  </div>
  <div class="alert-item-status">${badge}<span class="alert-item-last">${last}</span></div>
  <div class="alert-item-threshold">
    <span class="alert-item-direction">${direction}</span>
    <span class="alert-item-amount"><input id="${alertFieldId(key)}" inputmode="decimal" type="text" autocomplete="off" value="${amountForField(a.threshold)}" aria-label="${tText('detail.alert_price')} ${a.set_number}"
           data-change="changeAlertThreshold" data-arg="${key}" data-val="1" data-click="stopEvent" class="alert-item-field" />
    <span class="alert-item-currency">${a.currency_code}</span></span>
  </div>
  <button class="btn btn-secondary btn-sm alert-item-delete" data-click="deleteAlert"${genuine()} data-arg="${key}"
          aria-label="${tText('common.delete')}: ${a.set_number}" title="${tText('common.delete')}"
          data-arg2="${a.set_number}">${ico('delete')}</button>
</div>`;
}

/**
 * All price alerts in one place: in the set detail, an alert is only found once the set itself has been
 * found. Threshold as a field (saves on blur), plus the last price, without which it cannot be judged.
 */
async function loadAlertOverview() {
  const el = byId('alerts-list');
  if (!el) return;
  if (!el.childElementCount) frameLoading(el, { kind: 'rows', count: 3 });
  const d = await api('GET', '/v2/alerts');
  if (frameFailed(el, d, { again: 'loadAlertOverview', keep: !el.querySelector('.load-skeleton, .skeleton-list') }))
    return;
  const alerts = d.alerts || [];
  const access = d.bricklink_access !== false;
  showAccess(access);
  if (!alerts.length) {
    frameEmpty(el, { ico: 'alert', titleKey: 'alerts.empty', compact: true });
    return;
  }
  setHtml(
    el,
    alerts.map(a => alertRow(a, access)),
  );
}

/**
 * (Set, condition) from the row's key — one place, two readers.
 * @param {string} s
 */
function alertKey(s) {
  const i = String(s).lastIndexOf('|');
  return { setNumber: String(s).slice(0, i), condition: String(s).slice(i + 1) };
}

/** @param {string} key */
const alertFieldId = key => `alert-threshold-${key.replaceAll('|', '-')}`;

/**
 * @param {string} key
 * @param {string} value
 */
async function changeAlertThreshold(key, value) {
  const threshold = readAmount(value);
  // No silently writing back nonsense: whoever enters 0 or text should see that nothing happened, instead
  // of looking for an alert later that doesn't exist.
  if (!(threshold != null && threshold > 0)) {
    fieldError(alertFieldId(key), tText('alerts.bad_value'));
    return;
  }
  const { setNumber, condition } = alertKey(key);
  // Written via the EXISTING route on the set — the overview gets no write path of its own (see
  // routes/api/sets.ts).
  const d = await api('PUT', `/v2/sets/${encodeURIComponent(setNumber)}/alert`, { condition, threshold });
  if (!d?.success) showError(d);
  await loadAlertOverview();
}

/**
 * @param {string} key
 * @param {string} setNumber
 */
async function deleteAlert(key, setNumber) {
  // Restorable: the undo writes the old threshold back, so no question before (js/components/deletion.js).
  const { setNumber: sn, condition } = alertKey(key);
  const before = (await api('GET', `/v2/sets/${encodeURIComponent(sn)}/alert`))?.alerts?.find(
    a => a.condition === condition,
  );
  await deleteRestorable({
    request: () => api('DELETE', `/v2/sets/${encodeURIComponent(sn)}/alert?condition=${encodeURIComponent(condition)}`),
    message: tText('alerts.deleted', { set: setNumber }),
    undo: before
      ? async () => {
          const r = await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, {
            direction: before.direction === 'above' ? 'above' : 'below',
            threshold: Number(before.threshold),
            condition,
          });
          if (!r?.success) showError(r);
          return !!r?.success;
        }
      : undefined,
    after: loadAlertOverview,
  });
  await loadAlertOverview();
}

/**
 * Read price alerts from a CSV. Thresholds are not converted (a wrong exchange rate would be worse), but
 * apply in the account currency; a currency notice therefore reports with "info" rather than a success tone.
 */
async function importAlertsCsv() {
  const status = byId('alerts-csv-status');
  const d = await uploadCsv({
    field: 'alerts-csv-file',
    path: '/v2/alerts/import/csv',
    hints: a => [a.currency_note],
    after: loadAlertOverview,
    show: l => {
      if (status) status.textContent = l ? tText('import.running') : '';
    },
  });
  if (d) await loadAlertOverview();
}

// Names below are registry-exposed (index.html/connection.js/tests) — kept unchanged.
registerActions({
  loadAlertOverview,
  createAlert,
  changeAlertThreshold,
  importAlertsCsv,
  deleteAlert,
});

attachSetSuggest(byId('alert-new-set'), byId('alert-new-list'));
registerView('alerts', { open: loadAlertOverview });
