// The set detail dialog; code elsewhere opens it with jumpTo('setDetail', …).
import { emit } from '../../core/events.js';
import { registerTarget } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { accountCurrency, loggedInAccount, gallerySets, openSet } from '../../core/state.js';
import { setOpenSet } from '../../core/state-store.js';
import { esc, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { fullUrl, imgUrl, setDialogImage, thumbUrl, PLACEHOLDER_SET } from '../../generic/images.js';
import { byId, activeTab, setHtml } from '../../generic/dom.js';
import { fmtDate, fmtMoney } from '../../generic/format.js';
import { reportAtField, toast, showError } from '../../generic/messages.js';
import { deletedWithUndo } from '../../components/trash.js';
import { closeModal, loadLocationSelection, setQuantitiesField } from '../../components/detail-fields.js';
import { flushMissing } from '../../components/missing-saves.js';
import { loadAlert, setAlertField } from '../../components/price-alert-field.js';
import { delSet, reimportParts } from '../../components/set-commands.js';
import { priceChartSVG, renderMarketRows } from '../../components/charts.js';
import { chartWidth } from '../../generic/chart-axes.js';
import { tText } from '../../../i18n.js';
import { openAcqModal, renderAcqModalBody } from '../../components/purchase-dialogs.js';
import { summary } from '../../components/purchase-price-display.js';
import { showInstructions } from '../../components/set-instructions.js';
import { accountName, quantityBlock, subtitle } from '../../components/set-quantity.js';
import { background } from '../../generic/error-capture.js';
import { stored } from '../../core/storage.js';
import { yieldToMain } from '../../core/main-thread.js';
import { guestHides, isGuest } from '../../core/share-mode.js';
import { mountView } from '../../generic/templates.js';
import setDetailTemplate from '../../../../views/gallery/set-detail.html';
import { frameLoading } from '../../components/view-frame.js';
import { alertWithoutAccess, detailFailed, marketFromTile, setDetailHtml, setDetailState } from './set-detail-parts.js';

mountView(setDetailTemplate);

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
    if (ph?.success) renderMarketRows(ph);
    else marketFromTile(openSet, ph);
    if (ph?.success && ph.bricklink_access === false) alertWithoutAccess();
    const el = byId('m-sparkline-content');
    if (!el) return;
    // Both conditions in ONE chart — see priceChartSVG().
    setHtml(
      el,
      ph.success
        ? priceChartSVG(ph, sn.replace(/[^a-zA-Z0-9]/g, ''), chartWidth(el), multi)
        : html`<span class="text-small">${tText(ph.networkError ? 'chart.offline' : 'detail.no_history')}</span>`,
    );
  });
}

/**
 * Shown at once with a placeholder: on a slow connection a second tap opened it twice. Returns the card's
 * picture, shown right away and in full size once the set is loaded.
 * @param {string} sn
 */
function emptyDialog(sn) {
  byId('m-tit').textContent = sn;
  byId('m-subtitle').textContent = '';
  const card = cardImage(gallerySets.find(x => x.set_number === sn));
  setDialogImage(byId('m-img'), card ? imgUrl(thumbUrl(card) || card, true) : PLACEHOLDER_SET, PLACEHOLDER_SET);
  frameLoading(byId('m-det'), { kind: 'rows', count: 4 });
  // The previous set's chart would otherwise stay visible until this set's history arrives.
  for (const id of ['m-det-links', 'm-instr', 'm-alert']) byId(id)?.replaceChildren();
  // .chart-pending holds the curve's height until the history arrives (styles.css).
  setHtml(byId('m-sparkline-content'), html`<span class="text-small chart-pending">${tText('common.loading')}</span>`);
  const alertFold = document.getElementById('m-alert-fold');
  if (alertFold instanceof HTMLDetailsElement) alertFold.open = false;
  for (const id of ['m-alert-summary', 'm-instr-count']) if (byId(id)) byId(id).textContent = '';
  byId('set-modal').dataset.number = sn;
  return card;
}

/**
 * Without a connection, the dialog shows what the collection has already loaded instead of not opening at all.
 * @param {Awaited<ReturnType<typeof api<'GET', '/v2/sets/{set_number}'>>>} d @param {string} sn
 */
function offlineSet(d, sn) {
  const fromCache = d?.networkError ? gallerySets.find(x => x.set_number === sn) : undefined;
  if (fromCache) {
    toast(tText('detail.offline_status'), 'info');
    return fromCache;
  }
  byId('set-modal').classList.remove('open');
  detailFailed(d, sn);
  return undefined;
}

/** @param {NonNullable<Parameters<typeof setOpenSet>[0]>} set @param {ReturnType<typeof emptyDialog>} card */
function showSetHead(set, card) {
  setOpenSet(set);
  document.querySelector('#set-modal .more-menu')?.removeAttribute('open');
  byId('m-tit').textContent = set.name || set.set_number;
  setHtml(byId('m-subtitle'), subtitle(set));
  // fullUrl(): full resolution, even when image_local points at the _thumb file
  const img = byId('m-img');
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
  const load = () =>
    Promise.all([api('GET', `/v2/sets/${sn}`), api('GET', `/v2/sets/${sn}/acquisitions`), writableAccounts()]);
  // Back from the build list: its last change first, or the detail counts the missing parts without it.
  const saving = flushMissing();
  const answers = saving ? saving.then(load) : load();
  // Opening moves the focus, which lays out the whole dialog at once: in a task of its own.
  await yieldToMain();
  if (run !== setDetailState.detailRun) return;
  byId('set-modal').classList.add('open');
  const [d, ad, hm] = await answers;
  if (hm?.success) setDetailState.writableAccounts = hm.members.map(m => m.id);
  // Closed or another set opened in the meantime: draw nothing further.
  const current = () => run === setDetailState.detailRun && byId('set-modal').classList.contains('open');
  if (!current()) return;
  const set = d?.success ? d.set : offlineSet(d, sn);
  if (!set) return;
  showSetHead(set, card);
  // Head, fields and follow-ups in a task each: together they block a phone long enough to miss a tap.
  await yieldToMain();
  if (!current()) return;

  const content = setDetailHtml(sn, ad?.acquisitions || []);
  setHtml(byId('m-det-links'), content ? content.links : '');
  setHtml(byId('m-det'), content ? content.right : '');
  setHtml(byId('m-alert'), content ? content.alert : '');

  setQuantitiesField(set.quantity);
  showInstructions(set.instructions || [], sn, () => run === setDetailState.detailRun);
  // From here on, the alert handlers mean THIS dialog.
  setAlertField('m');
  await yieldToMain();
  if (!current()) return;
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
      if (byId('m-alert-no-access')) return;
      const state = byId('m-alert-state')?.textContent || '';
      if (byId('m-alert-summary')) byId('m-alert-summary').textContent = state ? `· ${state}` : '';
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
byId('set-modal').addEventListener('click', e => e.target === e.currentTarget && closeModal());

/** Saves on close, observed rather than hooked into each close path: a change just before closing was lost. */
function saveQuantityNow() {
  if (setDetailState.autosaveTimer !== null) clearTimeout(setDetailState.autosaveTimer);
  setDetailState.autosaveTimer = null;
  setDetailState.pendingQuantitySave?.();
}
if (typeof MutationObserver === 'function')
  new MutationObserver(() => {
    if (!byId('set-modal').classList.contains('open')) saveQuantityNow();
  }).observe(byId('set-modal'), { attributes: true, attributeFilter: ['class'] });

function autosaveSet() {
  if (!openSet) return;
  setQuantitiesField();
  if (setDetailState.autosaveTimer !== null) clearTimeout(setDetailState.autosaveTimer);
  const set = openSet;
  setDetailState.pendingQuantitySave = () => {
    setDetailState.pendingQuantitySave = null;
    const qty = parseInt(byId('m-qty').value, 10) || 1;
    changeQuantity({ quantity: qty }, qty - (set.quantity || qty), byId('m-qty'), set);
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
  if (d.degraded?.includes('purchase-price')) toast(tText('set.purchase_price_follows'), 'info');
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
      ? tText('detail.purchase_removed', { date: fmtDate(k.date || ''), price })
      : tText('detail.purchases_removed', { n: removed.length });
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
  if (!d?.success || !d.set || openSet?.set_number !== sn || !byId('set-modal').classList.contains('open')) return ad;
  setOpenSet(d.set);
  const acqs = ad?.acquisitions || [];
  const focused = field && field === document.activeElement ? field : null;
  const quantityEl = byId('m-quantity');
  if (quantityEl) setHtml(quantityEl, quantityBlock(d.set, acqs, setDetailState.writableAccounts));
  const newField = byId('m-qty');
  setQuantitiesField(d.set.quantity);
  const sumEl = byId('m-acq-summary');
  if (sumEl) setHtml(sumEl, summary(acqs, sn));
  if (byId('acq-modal').classList.contains('open')) renderAcqModalBody(sn, acqs, ad?.totals);
  setHtml(byId('m-subtitle'), subtitle(d.set));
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
      ? tText(`acq.${plural}_estimated`, { n, price: fmtMoney(price, latest.currency || accountCurrency) })
      : price == null
        ? tText(`acq.${plural}_without_price`, { n })
        : tText('settings.saved');
  toast(text, 'success', { text: tText('acq.change'), fn: () => openAcqModal(sn) });
}

// delSet() asks; the dialog closes only on an actual delete.
byId('btn-md').onclick = async () => {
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
  const n = parseInt(byId('m-qty').value || '1', 10);
  if (n <= 1) return;
  setQuantitiesField(n - 1);
  autosaveSet();
}

function mQtyInc() {
  setQuantitiesField(parseInt(byId('m-qty').value || '1', 10) + 1);
  autosaveSet();
}

registerActions({ mQtyDec, mQtyInc });

// Open sections are a per-browser habit.
const SECTIONS_KEY = 'bim_set_sections_closed';
const sections = () =>
  [...document.querySelectorAll('#set-modal details.m-section')].filter(d => d instanceof HTMLDetailsElement);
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
