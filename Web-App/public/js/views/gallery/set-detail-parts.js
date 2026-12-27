// The set dialog's markup: detail rows, storage, alert box and the message when a set cannot be shown.

import { alertAccessText } from '../../components/alert-access.js';
import { viewState } from '../../core/view-state.js';
import { accountCurrency, loggedInAccount, openSet } from '../../core/state.js';
import { html } from '../../core/escaping.js';
import { byId, ico, setHtml } from '../../generic/dom.js';
import { counted, fmtDate, fmtN } from '../../generic/format.js';
import { toast, discardToasts, showError } from '../../generic/messages.js';
import { pathFor } from '../../generic/route-names.js';
import { locationBlock } from '../../components/detail-fields.js';
import { alertBlock } from '../../components/price-alert-field.js';
import { detailRow, orStroke, openCapture, pnlBadge } from '../../components/components.js';
import { locale, t, tText } from '../../../i18n.js';
import { renderAcquisitionSummary } from '../../components/purchase-price-display.js';
import { quantityBlock } from '../../components/set-quantity.js';
import { guestSeesPrices, isGuest } from '../../core/share-mode.js';

export const setDetailState = viewState(() => ({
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
export function setDetailHtml(sn, acqs) {
  const set = openSet;
  if (!set) return null;
  const addedFmt = set.added_at ? fmtDate(set.added_at) : '—';
  // Per condition, from the price history query; one value for the whole set mixed new and used.
  const priceRow = html`<div class="m-value-header" id="m-market-rows" data-header="1" role="group" aria-label="${tText('detail.value')}"><div class="skeleton-row"></div><div class="skeleton-row short"></div></div>`;
  const pnlRow = '';
  const qtyRow = detailRow(t('detail.qty'), quantityBlock(set, acqs, setDetailState.writableAccounts), {
    class: 'dr-top',
    valueId: 'm-quantity',
    pair: true,
  });

  // A guest reads the rows only where the owner shows purchase prices, and edits nothing.
  const editPrices = isGuest()
    ? ''
    : html`<button class="btn btn-secondary btn-sm detail-button" data-click="openAcqModal" data-arg="${sn}">${ico('edit')} ${tText('detail.edit_prices')}</button>`;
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
    ${contentsRow(set, sn)}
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

/** The way to the set's build list, where missing parts are marked, with their count. Not for a guest: the
 * page is the owner's. @param {import('../../core/state.js').Tile} set @param {string} sn */
function contentsRow(set, sn) {
  if (isGuest()) return '';
  const missing = Number(set.missing_parts) || 0;
  return detailRow(
    t('detail.contents'),
    html`${missing ? html`<span class="m-missing" id="m-missing">${counted('common.n_missing', missing)}</span>` : ''}<a class="close-view" id="m-build-list" data-owner-only href="#/${pathFor('partslist')}?set=${encodeURIComponent(sn)}">${tText('detail.show_contents')}</a>`,
    { valueClass: 'dv-row dv-end dv-wrap', pair: true },
  );
}

/** Where the set is kept: the owner's, never shown to a share's guest.
 * @param {import('../../core/state.js').Tile} set @param {string} sn */
function storageRow(set, sn) {
  if (isGuest()) return '';
  return detailRow(
    t('detail.storage'),
    html`${locationBlock('m-storage', set.storage, html`data-change="saveSetLocation" data-arg="${sn}"`)}<button type="button" class="close-view" data-click="viewFromDialog" data-arg="locations">${tText('detail.locations_manage')}</button>`,
    { valueClass: 'dv-row dv-end dv-wrap', pair: true },
  );
}

/** Without BrickLink access no market price comes, so an alert could never fire: a sentence with the way
 * out stands where the fields were, and the folded summary says so too. */
export function alertWithoutAccess() {
  const target = byId('m-alert');
  if (isGuest() || !target) return;
  setHtml(target, html`<p class="hint-paragraph" id="m-alert-no-access">${alertAccessText()}</p>`);
  const summary = loggedInAccount?.isAdmin ? 'detail.alert_unavailable' : 'detail.alert_unavailable_ask';
  if (byId('m-alert-summary')) byId('m-alert-summary').textContent = `· ${tText(summary)}`;
}

/** Usually a link to a set that is (not yet) in this account: say so and offer to add it.
 * @param {import('../../../../frontend-types/api').ApiResponse<'GET', `/v2/sets/${string}`>} d @param {string} sn */
export function detailFailed(d, sn) {
  if (d?.status !== 404) {
    showError(d);
    return;
  }
  discardToasts();
  // A guest cannot add the set; he only learns that the share does not hold it.
  if (isGuest()) {
    toast(tText('detail.not_in_collection', { nr: sn }), 'info');
    return;
  }
  toast(tText('detail.not_in_collection', { nr: sn }), 'info', {
    text: tText('detail.now_add'),
    fn: () => {
      openCapture('set');
      const f = byId('add-num');
      if (f) {
        f.value = sn;
        f.focus();
      }
    },
  });
}

/** Without the price history (offline, a failed answer) the market price the tile already shows stands here
 * too; without one the row says why it is missing instead of claiming that there is no market price.
 * @param {import('../../core/state.js').Tile} set @param {{ networkError?: boolean, success?: boolean } | null | undefined} answer */
export function marketFromTile(set, answer) {
  const known = !!set.tile_price && set.tile_source === 'market';
  const pnl = known ? pnlBadge(set.tile_pnl_pct, set.avg_purchase_price ?? set.max_purchase_price) : '';
  const value = known
    ? html`<span class="wk-value price">${fmtN(set.tile_price, accountCurrency)}</span>${pnl ? html`<span class="wk-guv">${pnl}</span>` : ''}`
    : html`<span class="wk-value text-mut">${tText(answer?.networkError ? 'chart.offline' : 'finance.legend.error')}</span>`;
  setHtml(
    byId('m-market-rows'),
    html`<div class="wk-row"><span class="wk-label">${tText('detail.market_price')}</span>${value}</div>`,
  );
}
