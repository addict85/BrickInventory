// The set detail dialog; code elsewhere opens it with jumpTo('setDetail', …).
import { emit } from '../../core/events.js';
import { registerTarget } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { accountCurrency, loggedInAccount, gallerySets, openSet } from '../../core/state.js';
import { setOpenSet } from '../../core/state-store.js';
import { esc, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { fullUrl, imgUrl, setDialogImage, thumbUrl, PLACEHOLDER_SET } from '../../generic/images.js';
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
import { detailRow, orStroke, openCapture } from '../../components/components.js';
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
import { mountView } from '../../generic/templates.js';
import setDetailTemplate from '../../../../views/gallery/set-detail.html';
import { frameLoading } from '../../components/view-frame.js';

mountView(setDetailTemplate);

const setDetailState = viewState(() => ({
  // Moving only per acquisition: one set's acquisitions may belong to different accounts.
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

/** @param {string} sn @param {import('../../../../frontend-types/contract').Acquisition[]} acqs */
function setDetailHtml(sn, acqs) {
  const set = openSet;
  if (!set) return null;
  const addedFmt = set.added_at ? fmtDate(set.added_at) : '—';
  // Per condition, from the price history query; one value for the whole set mixed new and used.
  const priceRow = html`<div class="m-value-header" id="m-market-rows" data-header="1" role="group" aria-label="${tRaw('detail.value')}"><div class="skeleton-row"></div><div class="skeleton-row short"></div></div>`;
  const pnlRow = '';
  const qtyRow = detailRow(t('detail.qty'), quantityBlock(set, acqs, setDetailState.writableAccounts), {
    class: 'dr-top',
    valueId: 'm-quantity',
    pair: true,
  });

  // A guest reads the rows only where the owner shows purchase prices, and edits nothing.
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
  // The catalog's counts (the set as sold), unlike the owned pieces in the tiles above.
  const right = html`<dl>
    ${acqRows}
    ${detailRow(t('detail.year'), orStroke(set.year), PAIR)}
    ${detailRow(t('detail.theme'), orStroke(set.theme), PAIR)}
    ${qtyRow}
    ${detailRow(t('detail.pieces_catalog'), set.pieces ? set.pieces.toLocaleString(locale()) : '—', PAIR)}
    ${detailRow(t('detail.minifigs_catalog'), orStroke(set.minifigs), { valueId: 'm-minifigs-val', pair: true })}
    ${storageRow(set, sn)}
    ${detailRow(t('detail.created'), html`${ico('calendar')} ${addedFmt}`, { class: 'dr-quiet', pair: true })}</dl>`;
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
    if (ph?.success && ph.bricklink_access === false) alertWithoutAccess();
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

/** Without BrickLink access no market price comes, so an alert could never fire: a sentence with the way
 * out stands where the fields were, and the folded summary says so too. */
function alertWithoutAccess() {
  const target = G('m-alert');
  if (isGuest() || !target) return;
  const way = loggedInAccount?.isAdmin
    ? html` <button type="button" class="text-button" data-click="openBricklinkSettings">${tRaw('finance.no_access_enter')}</button>`
    : html` ${tRaw('finance.no_access_ask')}`;
  setHtml(target, html`<p class="hint-paragraph" id="m-alert-no-access">${tRaw('detail.alert_no_access')}${way}</p>`);
  const summary = loggedInAccount?.isAdmin ? 'detail.alert_unavailable' : 'detail.alert_unavailable_ask';
  if (G('m-alert-summary')) G('m-alert-summary').textContent = `· ${tRaw(summary)}`;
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
 * Shown at once with a placeholder: on a slow connection a second tap opened it twice. Returns the card's
 * picture, shown right away and in full size once the set is loaded.
 * @param {string} sn
 */
function emptyDialog(sn) {
  G('m-tit').textContent = sn;
  G('m-subtitle').textContent = '';
  const card = cardImage(gallerySets.find(x => x.set_number === sn));
  setDialogImage(G('m-img'), card ? imgUrl(thumbUrl(card) || card, true) : PLACEHOLDER_SET, PLACEHOLDER_SET);
  frameLoading(G('m-det'), { kind: 'rows', count: 4 });
  // The previous set's chart would otherwise stay visible until this set's history arrives.
  for (const id of ['m-det-links', 'm-instr', 'm-alert']) G(id)?.replaceChildren();
  // .chart-pending holds the curve's height until the history arrives (styles.css).
  setHtml(G('m-sparkline-content'), html`<span class="text-small chart-pending">${tRaw('common.loading')}</span>`);
  const alertFold = document.getElementById('m-alert-fold');
  if (alertFold instanceof HTMLDetailsElement) alertFold.open = false;
  for (const id of ['m-alert-summary', 'm-instr-count']) if (G(id)) G(id).textContent = '';
  G('set-modal').dataset.number = sn;
  return card;
}

/**
 * Without a connection, the dialog shows what the collection has already loaded instead of not opening at all.
 * @param {Awaited<ReturnType<typeof api<'GET', '/v2/sets/{set_number}'>>>} d @param {string} sn
 */
function offlineSet(d, sn) {
  const fromCache = d?.networkError ? gallerySets.find(x => x.set_number === sn) : undefined;
  if (fromCache) {
    toast(tRaw('detail.offline_status'), 'info');
    return fromCache;
  }
  G('set-modal').classList.remove('open');
  detailFailed(d, sn);
  return undefined;
}

/** @param {NonNullable<Parameters<typeof setOpenSet>[0]>} set @param {ReturnType<typeof emptyDialog>} card */
function showSetHead(set, card) {
  setOpenSet(set);
  document.querySelector('#set-modal .more-menu')?.removeAttribute('open');
  G('m-tit').textContent = set.name || set.set_number;
  setHtml(G('m-subtitle'), subtitle(set));
  // fullUrl(): full resolution, even when image_local points at the _thumb file
  const img = G('m-img');
  const source = card || cardImage(set);
  setDialogImage(img, fullUrl(source) || PLACEHOLDER_SET, PLACEHOLDER_SET);
  img.hidden = false;
}

/**
 * @param {string} sn
 */
async function openModal(sn) {
  // A row of the finances names a set the share may not show: then it does not open.
  if (guestHides('sets')) return;
  const run = ++setDetailState.detailRun;
  const card = emptyDialog(sn);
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
  const set = d?.success ? d.set : offlineSet(d, sn);
  if (!set) return;
  showSetHead(set, card);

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
  // The folded alert says in its summary whether one is set, so nobody has to open it to find out.
  background(
    loadAlert(sn).then(() => {
      if (G('m-alert-no-access')) return;
      const state = G('m-alert-state')?.textContent || '';
      if (G('m-alert-summary')) G('m-alert-summary').textContent = state ? `· ${state}` : '';
    }),
    'set-detail:loadAlert',
  );
  // The storage-location list belongs to the set's OWNER, not the viewer — see loadLocationSelection() for why.
  background(loadLocationSelection(set.owners), 'set-detail:loadLocationSelection');
}

/** The picture the gallery card shows (set-cards.js gridImage), so card and dialog never differ.
 * @param {{ image_local?: string | null, image_url?: string | null } | undefined} s */
const cardImage = s => s?.image_local || s?.image_url || '';

/** The accounts this one may write to, once; for a share's guest the route table refuses it on the page. */
const writableAccounts = () => (setDetailState.writableAccounts ? null : api('GET', '/v2/sets/household-members'));

/** From "more actions" in set detail: the currently open set. */
function reimportOpenSetParts() {
  if (openSet?.set_number) reimportParts(openSet.set_number);
}

// Escape closes the zoom via js/generic/dialogs.js, like every dialog.
G('set-modal').addEventListener('click', e => e.target === e.currentTarget && closeModal());

/** Saves on close, observed rather than hooked into each close path: a change just before closing was lost. */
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
 * A decrease names the acquisition that went and offers Undo; an increase names the estimated price.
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
  // The detail sits above the list: the list reloads where the reader left it.
  emit('collectionLoad', { restore: true });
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
 * The pressed button was replaced; focus goes to its successor, or to "+" when that is disabled.
 * @param {Element | null} field @param {Element | null} quantityEl
 */
function successor(field, quantityEl) {
  if (!(field instanceof HTMLElement) || !field.dataset.arg) return null;
  const buttons = [...(quantityEl?.querySelectorAll(`[data-arg="${field.dataset.arg}"]`) || [])];
  const enabled = buttons.filter(k => !k.hasAttribute('disabled'));
  return enabled.find(k => k instanceof HTMLElement && k.dataset.arg2 === field.dataset.arg2) ?? enabled[0] ?? null;
}

/**
 * Focus stays on the pressed button, the feedback at the field.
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
  const target = field?.id === 'm-qty' ? newField : successor(field, quantityEl);
  if (focused && target instanceof HTMLElement) target.focus({ preventScroll: true });
  reportAtField(target || quantityEl?.querySelector('[data-feedback]'));
  loadSetFollowups(sn, acqs);
  return ad;
}

/**
 * "+" usually adds the market price as an estimate, which changes the finances: the toast says so.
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

// delSet() asks; the dialog closes only on an actual delete.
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

// Open sections are a per-browser habit.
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
