// The collection as a table: sortable column headers and one row per set. The tiles live in collection.js.
import { tRaw, locale } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../generic/images.js';
import { G, ico, TRASH_ICON_SVG } from '../generic/dom.js';
import { fmtDate, fmtMoney, fmtN, isGift } from '../generic/format.js';
import { estimatedPurchase, pnlBadge, rowsButton } from './components.js';
import { genuine } from '../core/registry.js';
import { accountCurrency } from '../core/state.js';
import { isGuest } from '../core/share-mode.js';
/** @typedef {import('../core/state.js').Tile} Tile */

/** Sortable columns of the table: the first click sorts in the usual direction, the second reverses it. */
export const COLUMNS_SORT = /** @type {Record<string, [string, string]>} */ ({
  num: ['num_asc', 'num_desc'],
  name: ['name_asc', 'name_desc'],
  year: ['year_desc', 'year_asc'],
  qty: ['qty_desc', 'qty_asc'],
  purchase: ['purchase_desc', 'purchase_asc'],
});
/** @param {string} field @param {string} text */
function sortHead(field, text) {
  const so = G('gsort')?.value || '';
  const state = COLUMNS_SORT[field].includes(so) ? (so.endsWith('_desc') ? 'descending' : 'ascending') : 'none';
  return html`<th aria-sort="${state}"><button type="button" class="sort-button" data-click="sortSets" data-arg="${field}">${text}</button></th>`;
}

/** @param {Tile[]} list */
export function setsTable(list) {
  return html`<div class="tw"><table class="dt" aria-label="${tRaw('nav.collection')}"><thead><tr><th>${tRaw('col.image_th')}</th>${sortHead('num', tRaw('col.nr'))}${sortHead('name', tRaw('col.name'))}${sortHead('year', tRaw('detail.year'))}<th>${tRaw('detail.theme')}</th><th>${tRaw('detail.pieces')}</th><th>${tRaw('detail.minifigs')}</th>${sortHead('qty', tRaw('detail.qty'))}${sortHead('purchase', tRaw('gallery.card.bought'))}<th class="number">${tRaw('finance.col.purchase')}</th><th class="number">${tRaw('finance.stat.value')}</th><th>${tRaw('detail.instructions')}</th>${isGuest() ? '' : html`<th><span class="vh">${tRaw('common.actions')}</span></th>`}</tr></thead><tbody>${list.map(tableRow)}</tbody></table></div>`;
}

/** Amount for the whole quantity (the server's), with the unit price underneath: as in Finances.
 * @param {number} total @param {number} unit @param {number} qty */
function withUnit(total, unit, qty) {
  const amount = fmtMoney(total, accountCurrency);
  return qty > 1
    ? html`${amount}<span class="fin-per">${tRaw('finance.per', { price: fmtMoney(unit, accountCurrency) })}</span>`
    : amount;
}

/** @param {Tile} s */
function purchaseCell(s) {
  const buy = s.avg_purchase_price ?? s.max_purchase_price;
  if (buy == null || s.purchase_total == null) return html`<span class="text-mut">—</span>`;
  if (isGift(buy)) return html`<span class="gift-badge">${tRaw('finance.gift')}</span>`;
  const amount = withUnit(s.purchase_total, Number(buy), s.quantity || 1);
  return s.purchase_price_estimated ? estimatedPurchase(amount) : amount;
}

/** Market value of the quantity with the trend against the purchase price. @param {Tile} s */
function valueCell(s) {
  if (s.tile_value_total == null || !s.tile_price) return html`<span class="text-mut">—</span>`;
  const buy = s.avg_purchase_price ?? s.max_purchase_price;
  const pnl = isGift(buy) ? '' : pnlBadge(s.tile_pnl_pct, buy);
  const qty = s.quantity || 1;
  return html`${fmtN(s.tile_value_total, accountCurrency)}${qty > 1 ? html`<span class="fin-per">${tRaw('finance.per', { price: fmtN(s.tile_price, accountCurrency) })}</span>` : ''}${pnl ? html`<span class="tab-pnl" title="${tRaw('gallery.card.pnl_hint')}"><span class="vh">${tRaw('gallery.card.pnl_hint')}: </span>${pnl}</span>` : ''}`;
}

/** @param {Tile} s */
export function tableRow(s) {
  const src = s.image_local || s.image_url || '';
  const name = s.name || s.set_number;
  return html`<tr class="cursor-pointer" data-click="openModal" data-arg="${s.set_number}">
    <td>${src ? imageTag({ src: imgUrl(thumbUrl(src) || src, true), alt: '', ph: 'set' }) : html`<span class="image-ph" aria-hidden="true">${placeholderContent('set')}</span>`}</td>
    <td>${rowsButton({ click: 'openModal', arg: s.set_number }, html`<span class="item-number-small nowrap">${s.set_number}</span>`, tRaw('row.open', { name: s.name || s.set_number, nr: s.set_number }))}</td>
    <td>${s.name || '—'}</td><td>${s.year || '—'}</td><td>${s.theme || '—'}</td>
    <td>${s.pieces ? s.pieces.toLocaleString(locale()) : '—'}</td><td>${s.minifigs || '—'}</td>
    <td><span class="qbadge">×${s.quantity}</span></td>
    <td class="text-small">${s.last_purchase ? fmtDate(s.last_purchase) : '—'}</td>
    <td class="number">${purchaseCell(s)}</td><td class="number" data-tab-value-for="${s.set_number}">${valueCell(s)}</td>
    <td>${s.instructions?.length ? html`<span class="ibadge">${ico('list')}${s.instructions.length}</span>` : '—'}</td>
    ${isGuest() ? '' : rowActions(s, name)}
  </tr>`;
}

/** Re-import and delete: the owner's, never a share's guest's. @param {Tile} s @param {string} name */
function rowActions(s, name) {
  return html`<td class="rows-actions" data-click="stopEvent"><button class="btn bs btn-sm" data-click="reimportParts" data-arg="${s.set_number}" title="${tRaw('detail.reimport_parts')}" aria-label="${tRaw('gallery.row.reimport', { name })}">${ico('refresh')}</button><button class="btn bs btn-sm" data-click="delSet"${genuine()} data-arg="${s.set_number}" title="${tRaw('detail.delete')}" aria-label="${tRaw('gallery.row.delete', { name })}">${TRASH_ICON_SVG}</button></td>`;
}
