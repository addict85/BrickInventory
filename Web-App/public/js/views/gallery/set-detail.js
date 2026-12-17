// The set detail dialog: display, quantity, instructions, image zoom. It sits above the gallery and
// the acquisition dialog; code that must open it from elsewhere uses jumpTo('setDetail', …) from targets.js.
import { emit } from '../../core/events.js';
import { registerTarget } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { accountCurrency, loggedInAccount, gallerySets, openSet } from '../../core/state.js';
import { setOpenSet } from '../../core/state-store.js';
import { esc, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { fullUrl, setDialogImage, PLACEHOLDER_SET } from '../../generic/images.js';
import { G, ico, activeTab, setHtml } from '../../generic/dom.js';
import { fmtDate, fmtMoney } from '../../generic/format.js';
import { reportAtField, toast, discardToasts, showError } from '../../generic/messages.js';
import { deletedWithUndo } from '../../components/trash.js';
import {
  closeModal,
  loadLocationSelection,
  locationBlock,
  setQuantitiesField,
} from '../../components/detail-fields.js';
import { alertBlock, loadAlert, setAlertField } from '../../components/price-alert-field.js';
import { delSet, reimportParts } from '../../components/set-commands.js';
import { detailRow, orStroke, skeletonRows, openCapture } from '../../components/components.js';
import { priceChartSVG, renderMarketRows } from '../../components/charts.js';
import { chartWidth } from '../../generic/chart-axes.js';
import { locale, t, tRaw } from '../../../i18n.js';
import { openAcqModal, renderAcqModalBody } from '../../components/purchase-dialogs.js';
import { summary, renderAcquisitionSummary } from '../../components/purchase-price-display.js';
import { showInstructions } from '../../components/set-instructions.js';
import { accountName, quantityBlock, subtitle } from '../../components/set-quantity.js';
import { background } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { stored } from '../../core/storage.js';
import { guestHides, guestSeesPrices, isGuest } from '../../core/share-mode.js';

const setDetailState = viewState(() => ({
  // Moving happens only per acquisition (the acquisition dialog, row by row), never for a whole set:
  // several acquisitions of one set in a household can belong to different accounts. The server needs
  // acquisition_ids for that.
  detailRun: 0,
  /** Accounts this account may write to (server: household members); null = not loaded yet.
   * @type {number[] | null} */
  writableAccounts: null,
  /** @type {number | null} */
  autosaveTimer: null,
  /** The quantity change not yet saved; null when nothing is pending. @type {(() => void) | null} */
  pendingQuantitySave: null,
}));

const PAIR = { pair: true };

/** Content of the set dialog from openSet and the acquisitions: value under the image on the left,
 * the fields on the right; the price history itself is static markup below both, full width.
 * @param {string} sn @param {import('../../../../frontend-types/contract').Acquisition[]} acqs */
function setDetailHtml(sn, acqs) {
  const set = openSet;
  if (!set) return null;
  const addedFmt = set.added_at ? fmtDate(set.added_at) : '—';
  // Market price and its movement per condition, from the same query as the price history; here only
  // the placeholder. A single value for the whole set mixed new and used.
  const priceRow = html`<div class="m-value-header" id="m-market-rows" data-header="1" role="group" aria-label="${tRaw('detail.value')}"><div class="skeleton-row"></div><div class="skeleton-row short"></div></div>`;
  const pnlRow = '';
  const qtyRow = detailRow(t('detail.qty'), quantityBlock(set, acqs, setDetailState.writableAccounts), {
    class: 'dr-top',
    valueId: 'm-quantity',
    pair: true,
  });

  // Acquisition summary: compact read-only rows + button to open full editor. A share's guest reads the
  // rows only where the owner shows purchase prices, and has nothing to edit.
  const editPrices = isGuest()
    ? ''
    : html`<button class="btn bs btn-sm detail-button" data-click="openAcqModal" data-arg="${sn}">${ico('edit')} ${tRaw('detail.edit_prices')}</button>`;
  const acqRows = guestSeesPrices()
    ? detailRow(t('detail.purchase_price'), html`${renderAcquisitionSummary(acqs, sn)}${editPrices}`, {
        class: 'dr-top',
        valueId: 'm-acq-summary',
        valueClass: 'dv-stack',
        pair: true,
      })
    : '';

  const left = html`${priceRow}${pnlRow}`;
  setHtml(G('m-sparkline-content'), html`<span class="text-small">${tRaw('common.loading')}</span>`);
  // Both counts are the catalog's (the set as sold), not what this account owns: the label says so,
  // because the metric tiles above the collection count owned pieces.
  const right = html`<dl>
    ${acqRows}
    ${detailRow(t('detail.year'), orStroke(set.year), PAIR)}
    ${detailRow(t('detail.theme'), orStroke(set.theme), PAIR)}
    ${qtyRow}
    ${detailRow(t('detail.pieces_catalog'), set.pieces ? set.pieces.toLocaleString(locale()) : '—', PAIR)}
    ${detailRow(t('detail.minifigs_catalog'), orStroke(set.minifigs), { valueId: 'm-minifigs-val', pair: true })}
    ${storageRow(set, sn)}
    ${detailRow(
      t('detail.created'),
      html`${ico('calendar')} ${addedFmt} <span class="text-small">(${tRaw('detail.created_hint')})</span>`,
      { class: 'dr-quiet', pair: true },
    )}</dl>`;
  const alert = isGuest()
    ? html``
    : html`<dl>${detailRow(
        t('detail.alert'),
        alertBlock(
          sn,
          'm',
          (openSet?.conditions || []).includes('N') || !(openSet?.conditions || []).length ? 'N' : 'U',
        ),
        { class: 'alert-row dr-top', pair: true, valueClass: 'dv-row dv-end dv-wrap' },
      )}</dl>`;
  return { links: left, right: right, alert };
}

/** Where the set is kept: the owner's, never shown to a share's guest.
 * @param {import('../../core/state.js').Tile} set @param {string} sn */
function storageRow(set, sn) {
  if (isGuest()) return '';
  return detailRow(
    t('detail.storage'),
    html`${locationBlock('m-storage', set.storage, html`data-change="saveSetLocation" data-arg="${sn}"`)}<button type="button" class="close-view" data-click="viewFromDialog" data-arg="locations">${tRaw('detail.locations_manage')}</button>`,
    { valueClass: 'dv-row dv-end dv-wrap', pair: true },
  );
}

/** Load the price history in the background, without holding up the dialog.
 * @param {string} sn @param {import('../../../../frontend-types/contract').Acquisition[]} acqs */
function loadSetFollowups(sn, acqs) {
  const prices = (/** @type {string} */ condition) =>
    new Set(
      acqs
        .filter(a => a.condition === condition && a.purchase_price != null)
        .map(a => a.unit_price ?? a.purchase_price),
    );
  const multi = new Set(['N', 'U'].filter(condition => prices(condition).size > 1));
  // The answer can arrive after closing or after switching sets; then it no longer belongs in the dialog.
  api('GET', `/v2/sets/${sn}/price-history`).then(ph => {
    if (!openSet || openSet.set_number !== sn) return;
    renderMarketRows(ph);
    const el = G('m-sparkline-content');
    if (!el) return;
    // Both conditions in ONE chart — see priceChartSVG().
    setHtml(
      el,
      ph.success
        ? priceChartSVG(ph, sn.replace(/[^a-zA-Z0-9]/g, ''), chartWidth(el), multi)
        : html`<span class="text-small">${tRaw(ph.networkError ? 'chart.offline' : 'detail.no_history')}</span>`,
    );
  });
}

/** Usually a link to a set that is (not yet) in this account: say so and offer to add it.
 * @param {import('../../../../frontend-types/api').ApiResponse<'GET', `/v2/sets/${string}`>} d @param {string} sn */
function detailFailed(d, sn) {
  if (d?.status !== 404) {
    showError(d);
    return;
  }
  discardToasts();
  // A guest cannot add the set; he only learns that the share does not hold it.
  if (isGuest()) {
    toast(tRaw('detail.not_in_collection', { nr: sn }), 'info');
    return;
  }
  toast(tRaw('detail.not_in_collection', { nr: sn }), 'info', {
    text: tRaw('detail.now_add'),
    fn: () => {
      openCapture('set');
      const f = G('add-num');
      if (f) {
        f.value = sn;
        f.focus();
      }
    },
  });
}

/**
 * @param {string} sn
 */
async function openModal(sn) {
  // A row of the finances names a set the share may not show: then it does not open.
  if (guestHides('sets')) return;
  const run = ++setDetailState.detailRun;
  // The dialog appears right away, with a placeholder: on a slow connection nothing happened until
  // the answer arrived, and a second tap opened it twice.
  G('m-tit').textContent = sn;
  G('m-subtitle').textContent = '';
  setDialogImage(G('m-img'), PLACEHOLDER_SET, PLACEHOLDER_SET);
  setHtml(G('m-det'), skeletonRows(4, tRaw('common.loading')));
  // The previous set's chart would otherwise stay visible until this set's history arrives.
  G('m-sparkline-content')?.replaceChildren();
  G('m-det-links')?.replaceChildren();
  G('m-instr').replaceChildren();
  G('m-alert')?.replaceChildren();
  G('m-instr-count').textContent = '';
  G('set-modal').dataset.number = sn;
  applySections();
  G('set-modal').classList.add('open');
  const [d, ad, hm] = await Promise.all([
    api('GET', `/v2/sets/${sn}`),
    api('GET', `/v2/sets/${sn}/acquisitions`),
    writableAccounts(),
  ]);
  if (hm?.success) setDetailState.writableAccounts = hm.members.map(m => m.id);
  // Closed or another set opened in the meantime: draw nothing further.
  if (run !== setDetailState.detailRun || !G('set-modal').classList.contains('open')) return;
  // Without a connection, the dialog shows what the collection has already loaded instead of not opening at all.
  const fromCache = !d?.success && d?.networkError ? gallerySets.find(x => x.set_number === sn) : undefined;
  if (fromCache) toast(tRaw('detail.offline_status'), 'info');
  if (!d?.success && !fromCache) {
    G('set-modal').classList.remove('open');
    detailFailed(d, sn);
    return;
  }
  const set = d?.success ? d.set : fromCache;
  if (!set) return;
  setOpenSet(set);
  document.querySelector('#set-modal .more-menu')?.removeAttribute('open');
  G('m-tit').textContent = set.name || set.set_number;
  setHtml(G('m-subtitle'), subtitle(set));
  // fullUrl(): full resolution, even when image_local points at the _thumb file
  const img = G('m-img');
  setDialogImage(img, fullUrl(set.image_local || set.image_url) || PLACEHOLDER_SET, PLACEHOLDER_SET);
  img.hidden = false;

  const content = setDetailHtml(sn, ad?.acquisitions || []);
  setHtml(G('m-det-links'), content ? content.links : '');
  setHtml(G('m-det'), content ? content.right : '');
  setHtml(G('m-alert'), content ? content.alert : '');

  setQuantitiesField(set.quantity);

  showInstructions(set.instructions || [], sn, () => run === setDetailState.detailRun);
  // From here on, the alert handlers mean THIS dialog.
  setAlertField('m');
  G('set-modal').classList.add('open');
  ownersFields(sn, set);

  loadSetFollowups(sn, ad?.acquisitions || []);
}

/** Alerts and storage locations are the owner's; a share's guest sees neither.
 * @param {string} sn @param {import('../../core/state.js').Tile} set */
function ownersFields(sn, set) {
  if (isGuest()) return;
  background(loadAlert(sn), 'set-detail:loadAlert');
  // The storage-location list belongs to the set's OWNER, not the viewer — see loadLocationSelection() for why.
  background(loadLocationSelection(set.owners), 'set-detail:loadLocationSelection');
}

/** The accounts this one may write to, once; for a share's guest the route table refuses it on the page. */
const writableAccounts = () => (setDetailState.writableAccounts ? null : api('GET', '/v2/sets/household-members'));

/** From "more actions" in set detail: the currently open set. */
function reimportOpenSetParts() {
  if (openSet?.set_number) reimportParts(openSet.set_number);
}

// Escape closes the zoom via js/generic/dialogs.js, like every dialog.
G('set-modal').addEventListener('click', e => e.target === e.currentTarget && closeModal());

/** Save right away when closing: the dialog forgets openSet, and a change 400 ms after "−" was
 * closed got lost. Observed instead of hooked into every close path (button, Esc, backdrop,
 * acquisition dialog). */
function saveQuantityNow() {
  if (setDetailState.autosaveTimer !== null) clearTimeout(setDetailState.autosaveTimer);
  setDetailState.autosaveTimer = null;
  setDetailState.pendingQuantitySave?.();
}
if (typeof MutationObserver === 'function')
  new MutationObserver(() => {
    if (!G('set-modal').classList.contains('open')) saveQuantityNow();
  }).observe(G('set-modal'), { attributes: true, attributeFilter: ['class'] });

function autosaveSet() {
  if (!openSet) return;
  setQuantitiesField();
  if (setDetailState.autosaveTimer !== null) clearTimeout(setDetailState.autosaveTimer);
  const set = openSet;
  setDetailState.pendingQuantitySave = () => {
    setDetailState.pendingQuantitySave = null;
    const qty = parseInt(G('m-qty').value, 10) || 1;
    changeQuantity({ quantity: qty }, qty - (set.quantity || qty), G('m-qty'), set);
  };
  setDetailState.autosaveTimer = setTimeout(saveQuantityNow, 400);
}

/** The stepper of one account in a household: a single step, relative, for exactly this account.
 * @param {string} account @param {string} step */
function quantityPerAccount(account, step) {
  const id = Number(account),
    n = Number(step);
  if (!openSet || !Number.isInteger(id) || !n) return;
  const button = document.querySelector(`#m-quantity [data-account="${id}"] [data-arg2="${n}"]`);
  changeQuantity({ quantity_delta: n, ...(id === loggedInAccount?.id ? {} : { owner_user_id: id }) }, n, button);
}

/**
 * Save, then reload everything in the detail that depends on quantity (stepper, acquisition prices,
 * the value header with gains/losses, and the acquisition line in the chart). A decrease names the
 * acquisition that went away and offers Undo like a delete; an increase names the estimated price.
 * @param {{ quantity?: number, quantity_delta?: number, owner_user_id?: number }} body @param {number} step
 * @param {Element | null} field @param {import('../../core/state.js').Tile | null} [set] the set, even if the dialog is already closed
 */
async function changeQuantity(body, step, field, set = openSet) {
  if (!set || !step) return;
  const sn = set.set_number;
  const d = await api('PUT', `/v2/sets/${esc(sn)}`, body);
  if (!d.success) {
    showError(d);
    return;
  }
  // Saved, but without a market price for the new acquisition: it follows with the price job.
  if (d.degraded?.includes('purchase-price')) toast(tRaw('set.purchase_price_follows'), 'info');
  if (d.dropped?.length) reportRemovedPurchase(sn, d, body.owner_user_id);
  const ad = await refreshDetail(sn, field);
  if (step > 0 && ad) reportNewCopies(sn, ad.acquisitions, step);
  emit('collectionLoad');
  if (activeTab() === 'finance') emit('financesLoad');
}

/** "Purchase from 09/13/2026 (€250.00) removed" with Undo; the acquisition sits in the trash.
 * @param {string} sn @param {import('../../../../frontend-types/contract').QuantityChanged} d @param {number} [accountId] */
function reportRemovedPurchase(sn, d, accountId) {
  const removed = d.dropped || [];
  const k = removed[0];
  const price = k?.purchase_price != null ? ` (${fmtMoney(k.purchase_price, k.currency || accountCurrency)})` : '';
  const owner = accountId ? (openSet?.owners || []).find(o => o.id === accountId) : null;
  const text =
    removed.length === 1 && k
      ? tRaw('detail.purchase_removed', { date: fmtDate(k.date || ''), price })
      : tRaw('detail.purchases_removed', { n: removed.length });
  const ids = typeof d.trash === 'number' ? [d.trash] : d.trash || [];
  deletedWithUndo(owner ? `${text} · ${accountName(owner)}` : text, { trash: ids }, () => {
    if (openSet?.set_number === sn) refreshDetail(sn, null);
  });
}

/**
 * Re-fetch the set and its acquisitions, and redraw the quantity block, the acquisition prices, the
 * header line and the value header with its chart. Focus stays on the pressed button, the feedback
 * sits at the field.
 * @param {string} sn @param {Element | null} field
 */
async function refreshDetail(sn, field) {
  const [d, ad] = await Promise.all([
    api('GET', `/v2/sets/${esc(sn)}`),
    api('GET', `/v2/sets/${esc(sn)}/acquisitions`),
  ]);
  if (!d?.success || !d.set || openSet?.set_number !== sn || !G('set-modal').classList.contains('open')) return ad;
  setOpenSet(d.set);
  const acqs = ad?.acquisitions || [];
  const focused = field && field === document.activeElement ? field : null;
  const quantityEl = G('m-quantity');
  if (quantityEl) setHtml(quantityEl, quantityBlock(d.set, acqs, setDetailState.writableAccounts));
  const newField = G('m-qty');
  setQuantitiesField(d.set.quantity);
  const sumEl = G('m-acq-summary');
  if (sumEl) setHtml(sumEl, summary(acqs, sn));
  if (G('acq-modal').classList.contains('open')) renderAcqModalBody(sn, acqs, ad?.totals);
  setHtml(G('m-subtitle'), subtitle(d.set));
  // The pressed button has been replaced; focus goes to its successor, or, if that is disabled (last
  // "−"), to "+".
  const accountId = field instanceof HTMLElement ? field.dataset.arg : undefined;
  const buttons = accountId ? [...(quantityEl?.querySelectorAll(`[data-arg="${accountId}"]`) || [])] : [];
  const target =
    field?.id === 'm-qty'
      ? newField
      : (buttons.find(
          k =>
            k instanceof HTMLElement &&
            k.dataset.arg2 === /** @type {HTMLElement} */ (field).dataset.arg2 &&
            !k.hasAttribute('disabled'),
        ) ??
        buttons.find(k => !k.hasAttribute('disabled')) ??
        null);
  if (focused && target instanceof HTMLElement) target.focus({ preventScroll: true });
  reportAtField(target || quantityEl?.querySelector('[data-feedback]'));
  loadSetFollowups(sn, acqs);
  return ad;
}

/**
 * "+" creates an acquisition, usually with the market price as an estimate. That changes the
 * finances, so the toast says so with the amount and offers "Change" instead of only reporting "Saved".
 * @param {string} sn @param {import('../../../../frontend-types/contract').Acquisition[] | null | undefined} acqs @param {number} n
 */
function reportNewCopies(sn, acqs, n) {
  const latest = [...(acqs || [])].sort((a, b) => (b.id || 0) - (a.id || 0))[0];
  const price = latest?.purchase_price;
  const plural = n > 1 ? 'copies' : 'copy';
  const text =
    price != null && latest.price_estimated
      ? tRaw(`acq.${plural}_estimated`, { n, price: fmtMoney(price, latest.currency || accountCurrency) })
      : price == null
        ? tRaw(`acq.${plural}_without_price`, { n })
        : tRaw('settings.saved');
  toast(text, 'success', { text: tRaw('acq.change'), fn: () => openAcqModal(sn) });
}

// No separate confirmation here anymore — delSet() asks (see there). The dialog closes only on an
// actual delete; otherwise it would state empty after a "Cancel".
G('btn-md').onclick = async () => {
  if (!openSet) return;
  if (await delSet(openSet.set_number)) closeModal();
};

registerTarget({ setDetail: openModal });

// Names below are registry-exposed (data-click/data-change in index.html, or connection.js) — kept unchanged.
registerActions({
  reimportOpenSetParts,
  autosaveSet,
  quantityPerAccount,
  openModal,
});

function mQtyDec() {
  const n = parseInt(G('m-qty').value || '1', 10);
  if (n <= 1) return;
  setQuantitiesField(n - 1);
  autosaveSet();
}

function mQtyInc() {
  setQuantitiesField(parseInt(G('m-qty').value || '1', 10) + 1);
  autosaveSet();
}

registerActions({ mQtyDec, mQtyInc });

// Which sections of the set dialog are open is a per-browser habit: whoever never reads the instructions
// keeps them folded for every set.
const SECTIONS_KEY = 'bim_set_sections_closed';
const sections = () =>
  /** @type {HTMLDetailsElement[]} */ ([...document.querySelectorAll('#set-modal details.m-section')]);
function applySections() {
  const closed = new Set((stored.get(SECTIONS_KEY) || '').split(',').filter(Boolean));
  for (const d of sections()) d.open = !closed.has(d.dataset.section ?? '');
}
for (const d of sections())
  d.addEventListener('toggle', () =>
    stored.set(
      SECTIONS_KEY,
      sections()
        .filter(x => !x.open)
        .map(x => x.dataset.section)
        .join(','),
    ),
  );
