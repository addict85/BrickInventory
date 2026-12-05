// The rows of the finance tables (sets, parts, figures) and their sums: one row per purchase,
// the market value for its condition, the status of the price. finances.js decides what is shown.
import { condBadges, ownerBadges, accountDisplay, pnlBadge, estimatedPurchase, rowsButton } from './components.js';
import { colorName, t, tRaw } from '../i18n.js';
import { html, joinHtml } from './escaping.js';
import { imageTag, placeholderContent, fullUrl, imgUrl, thumbUrl } from './images.js';
import { ico } from './dom.js';
import { fmtDate, fmtMoney, fmtN, fmtPct } from './format.js';
/** @typedef {{ withoutMarket: number, partial: boolean, valued: number, total: number, costBasis: number | null, marketValue: number }} FinBasis */

/**
 * "Market price present or not" badge with only two states: whether the price came from the
 * cache or fresh changes nothing about the number. title AND aria-label, otherwise it is an
 * unexplained symbol for screen readers too.
 */
/** @param {{ error?: string | null, error_code?: string | null, no_price?: boolean | null, bl_unknown?: boolean | null }} s */
function priceStatusBadge(s, neutral = false) {
  // Without BrickLink access nothing was fetched, so nothing failed: the reason alone, grey.
  if (s.error && s.error_code === 'no_bricklink_access')
    return html`<span class="pst pst-empty" title="${s.error}" role="img" aria-label="${s.error}">–</span>`;
  // If the price is missing almost everywhere (service hasn't run yet), it is not this row's
  // error: grey instead of red, with the reason in the tooltip.
  if (s.error) {
    const title = `${t('finance.price_failed')}: ${s.error}`;
    return html`<span class="pst ${neutral ? 'pst-empty' : 'pst-err'}" title="${title}" role="img" aria-label="${title}">${neutral ? '–' : ico('warning')}</span>`;
  }
  // No checkmark without a market price: it said "present" over an empty column.
  if (s.no_price) {
    const title = t(s.bl_unknown ? 'finance.price_unknown_bl' : 'finance.price_none');
    return html`<span class="pst pst-empty" title="${title}" role="img" aria-label="${title}">–</span>`;
  }
  const title = t('finance.price_loaded');
  return html`<span class="pst pst-ok" title="${title}" role="img" aria-label="${title}">${ico('ok')}</span>`;
}

/** What a table row needs besides its own data.
 * @typedef {{ cur: string, severalAccounts: boolean, errorNeutral: boolean }} RowContext */
/** @typedef {import('../../frontend-types/contract').ValuationSet & { error?: string | null, owners?: { id: number, username: string }[] }} ValuedSet */
/** @typedef {ValuedSet['acquisitions'][number]} SetAcquisition */
/** @typedef {import('../../frontend-types/contract').PartsValuationResponse['parts'][number] | import('../../frontend-types/contract').FigsValuationResponse['figs'][number]} ManualItem */
/** @typedef {ManualItem['acquisitions'][number]} ManualAcquisition */

/** When rows from several accounts show, each names its account — even the viewer's own; otherwise
 * the same set twice looks like a bug. @param {{ owners?: { id: number, username: string }[] }} it @param {boolean} multiAccount */
function owners(it, multiAccount) {
  return multiAccount && it.owners?.length
    ? it.owners.map(
        o =>
          html`<span class="cond-badge owner-badge"><span class="vh">${tRaw('finance.account')}: </span>${accountDisplay(o)}</span>`,
      )
    : ownerBadges(it);
}

const condBadge = (/** @type {string} */ c) => condBadges({ conditions: [c] });
/** Row's market value, with the unit price underneath when there's more than one, as with the purchase
 * price: a dedicated column for it was almost always empty for sets. @param {number} total @param {number} unit @param {unknown} qty @param {string} cur */
const valueWithUnit = (total, unit, qty, cur) =>
  (parseInt(String(qty), 10) || 1) > 1 && unit > 0
    ? html`${fmtN(total, cur)}<span class="fin-per">${tRaw('finance.per', { price: fmtN(unit, cur) })}</span>`
    : fmtN(total, cur);
/** A missing market value looks the same in row, sum and card: a dash, "price missing" for screen readers. */
const noValue = () =>
  html`<span class="text-mut" title="${tRaw('finance.price_missing_short')}"><span aria-hidden="true">—</span><span class="vh">${tRaw('finance.price_missing_short')}</span></span>`;
/**
 * Parts and minifigs rows open their detail like the card in the gallery tab: a table where only the
 * set rows react to a click would look broken.
 * @param {{ fig_number?: string, part_number?: string, color_id?: number }} it */
const manTarget = (/** @type {{ fig_number?: string, part_number?: string, color_id?: number }} */ it) =>
  it.fig_number
    ? { click: 'openManDetail', arg: 'fig', arg2: it.fig_number, arg3: 0 }
    : { click: 'openManDetail', arg: 'part', arg2: it.part_number ?? '', arg3: it.color_id || 0 };
/** @param {{ fig_number?: string, part_number?: string, color_id?: number }} it */
const manArgs = it =>
  it.fig_number
    ? html`data-click="openManDetail" data-arg="fig" data-arg2="${it.fig_number}" data-arg3="0"`
    : html`data-click="openManDetail" data-arg="part" data-arg2="${it.part_number ?? ''}" data-arg3="${it.color_id || 0}"`;
/** A minifig price estimated from part prices gets "≈" and the coverage.
 * @param {{ estimated_from_parts?: boolean | null, abdeckung?: number | null }} it @param {import('./escaping.js').Markup | string} markup */
function estimatedMark(it, markup) {
  if (!it.estimated_from_parts) return markup;
  // Like every other percentage: the UI language's format ("80%" in de-CH), not a hand-made "80 %".
  const p = it.abdeckung != null ? fmtPct(it.abdeckung * 100, { places: 0, sign: false }) : '?';
  const hint = tRaw('finance.off_parts_estimated', { p });
  return html`<span title="${hint}"><span role="img" aria-label="${hint}">≈</span> ${markup}</span>`;
}

/** On a phone the purchase price column is missing; the row underneath then says the purchase price is
 * estimated. @param {{ price_estimated?: boolean } | null | undefined} acq */
function belowEstimated(acq) {
  return acq?.price_estimated ? html` · ${estimatedPurchase(tRaw('finance.purchase_estimated'))}` : '';
}

/** On a phone the purchase price column is missing; the row's purchase price then goes under the name.
 * @param {number | null | undefined} total the server's purchase_total @param {string} cur */
function belowPurchase(total, cur) {
  if (total == null) return '';
  return html`<span class="fin-sub-purchase"> · ${tRaw('finance.col.purchase')} ${fmtMoney(total, cur)}</span>`;
}

/** Without a market price: a dash under the column header on desktop, worded out on a phone and without an
 * empty P&L cell. The phone words the same state as the status symbol on desktop: "none known"
 * and "fetch failed" are different things to fix. */
const noMarket = (failed = false) =>
  html`<span class="fin-strich">${noValue()}</span><span class="fin-no-market">${tRaw(failed ? 'finance.legend.error' : 'finance.no_market_price')}</span>`;
/** The phone words the same state as the status symbol: only a real fetch error reads "failed",
 * not missing BrickLink access nor an outage across most rows.
 * @param {{ error?: string | null, error_code?: string | null }} s @param {boolean} neutral */
const fetchFailed = (s, neutral) => !!s.error && !neutral && s.error_code !== 'no_bricklink_access';
const noPnl = () => html`<span class="text-mut fin-guv-empty">—</span>`;

/** The numbers of a row: of the acquisition if there is one, else of the item. avg_price first — as
 * everywhere since the price-model switch. @param {ManualItem} it @param {ManualAcquisition | null} acq */
function pmValues(it, acq) {
  const src = acq ?? it;
  const purchase = src.purchase_price != null ? Number(src.purchase_price) : null;
  return {
    purchaseTotal: src.purchase_total,
    qty: acq ? acq.quantity : it.quantity || 1,
    current: acq ? Number(acq.avg_price ?? 0) : Number(it.avg_price ?? 0),
    purchase,
    total: src.value_total ?? 0,
    pnl: src.pnl_percent,
  };
}

/** @param {ManualItem} it */
function pmImage(it) {
  const kind = it.fig_number ? 'figur' : 'teil';
  const source = it.image_local || it.image_url;
  if (!source) return html`<span class="image-ph" aria-hidden="true">${placeholderContent(kind)}</span>`;
  return imageTag({
    src: imgUrl(thumbUrl(source) || source, true),
    orig: imgUrl(it.image_url || ''),
    alt: '',
    ph: kind,
  });
}

/** @param {ManualItem} it @param {import('./escaping.js').Markup} label @param {ManualAcquisition | null} acq @param {RowContext} ctx @param {string} text visible name without markup */
function pmRow(it, label, acq, ctx, text) {
  const cur = ctx.cur;
  const { qty, current, purchase, purchaseTotal, total, pnl } = pmValues(it, acq);
  const img = pmImage(it);
  // The former third parameter onclickAttr was never set by any caller — that branch was dead and would
  // have been blocked by the CSP as an inline handler.
  return html`<tr class="cursor-pointer" ${manArgs(it)}>
    <td class="fin-image">${img}</td>
      <td class="fin-name"><span class="fin-name-text">${rowsButton(manTarget(it), label, tRaw('row.open', { name: text, nr: it.fig_number || it.part_number || '' }))}${acq ? html` ${condBadge(acq.condition)}` : ''} ${owners(it, ctx.severalAccounts)}</span><span class="fin-sub">×${qty}${belowPurchase(purchaseTotal, cur)}${belowEstimated(acq)}</span></td>
    <td class="fin-detail number"><span class="qbadge">×${qty}</span></td>
    <td class="fin-detail fin-date">${acq?.created_at ? fmtDate(acq.created_at) : ''}</td>
    <td class="fin-detail price-cell number">${purchaseCell(purchase, purchaseTotal, qty, cur, acq)}</td>
    <td class="fin-value price-total number">${total > 0 ? estimatedMark(/** @type {{ estimated_from_parts?: boolean | null, abdeckung?: number | null }} */ (it), valueWithUnit(total, current, qty, cur)) : noMarket()}</td>
    <td class="fin-guv number">${pnlBadge(pnl, purchase) || noPnl()}</td>
    <td class="fin-status">${priceStatusBadge({ no_price: !(current > 0) })}</td>
  </tr>`;
}

/** One row per purchase-price entry (at least one), each with the market price for its condition.
 * @param {ManualItem} it @param {import('./escaping.js').Markup} label @param {RowContext} ctx */
export function pmRows(it, label, ctx) {
  // The row button's name holds what's visibly shown (WCAG 2.5.3), without the label's markup.
  const colorSuffix = 'color_name' in it && it.color_name ? ` (${colorName(String(it.color_name))})` : '';
  const text =
    'fig_number' in it && it.fig_number
      ? String(it.fig_name || it.fig_number)
      : `${'part_name' in it ? it.part_name || it.part_number : ''}${colorSuffix}`;
  const acqs = it.acquisitions || [];
  if (!acqs.length) return pmRow(it, label, null, ctx, text);
  return joinHtml(acqs.map(a => pmRow(it, label, a, ctx, text)));
}

/** Like the gallery tile: if the preview does not load, the original follows before the placeholder.
 * @param {string | null | undefined} source */
function setImage(source) {
  if (!source) return html`<span class="image-ph" aria-hidden="true">${placeholderContent('set')}</span>`;
  return imageTag({ src: imgUrl(thumbUrl(source) || source, true), orig: imgUrl(fullUrl(source)), alt: '', ph: 'set' });
}

// One full row per purchase-price entry, each with the market price for its own condition: otherwise a
// used entry would also value a newly-bought copy as used. No totals row and no indentation — the rows
// are peer purchases, not a breakdown.
/** @param {ValuedSet} s @param {SetAcquisition | null} acq @param {RowContext} ctx */
export function setRow(s, acq, ctx) {
  const { cur, errorNeutral } = ctx;
  const hasPrice = !s.error;
  const qty = acq ? acq.quantity : s.quantity;
  const purchase = acq ? acq.purchase_price : s.purchase_price;
  const purchaseTotal = acq ? acq.purchase_total : s.purchase_total;
  const market = acq ? acq.avg_price : s.avg_price;
  const total = acq ? acq.value_total : s.value_total;
  // Per-row P&L from the server, against THIS entry's purchase price.
  const pnl = acq ? acq.pnl_percent : s.pnl_percent;
  const dateSrc = acq ? acq.created_at : s.added_at;
  // The error message lives in the status symbol (tooltip), not in the total: there it broke the
  // column into five lines.
  return html`<tr class="cursor-pointer" data-click="openModal" data-arg="${s.set_number}">
  <td class="fin-image">${setImage(s.image_local || s.image_url)}</td>
  <td class="fin-detail"><span class="number-small">${s.set_number}</span></td>
    <td class="fin-name">${rowsButton({ click: 'openModal', arg: s.set_number }, s.name || '—', tRaw('row.open', { name: s.name || s.set_number, nr: s.set_number }))}${s.year ? html` <span class="fin-year">${s.year}</span>` : ''}${acq ? html` ${condBadge(acq.condition)}` : ''} ${owners(s, ctx.severalAccounts)}<span class="fin-sub">${s.set_number}${s.year ? html` · ${s.year}` : ''} · ×${qty}${belowPurchase(purchaseTotal, cur)}${belowEstimated(acq)}</span></td>
  <td class="fin-detail number"><span class="qbadge">×${qty}</span></td>
  <td class="fin-detail fin-date">${dateSrc ? fmtDate(dateSrc) : '—'}</td>
  <td class="fin-detail price-cell number">${purchaseCell(purchase, purchaseTotal, qty, cur, acq)}</td>
  <td class="fin-value number price-total">${hasPrice && Number(total) > 0 ? valueWithUnit(Number(total), Number(market), qty, cur) : noMarket(fetchFailed(s, errorNeutral))}</td>
  <td class="fin-guv number">${pnlBadge(pnl, purchase) || noPnl()}</td>
    <td class="fin-status">${priceStatusBadge(s, errorNeutral)}</td>
</tr>`;
}

/** Under all sections: the total over every section (only when there are several — with one it
 * would repeat that table's sum) and the comparable positions, the only pair whose difference is
 * a gain or loss. Absent when neither adds anything.
 * @param {{ sets: number, parts: number, figs: number, all: number }} purchase
 * @param {{ sets: number, parts: number, figs: number, all: number }} value @param {string} cur
 * @param {FinBasis} basis @param {boolean} severalSections */
export function totalsTable(purchase, value, cur, basis, severalSections) {
  const row = (/** @type {string} */ name, /** @type {number} */ buy, /** @type {number} */ w, note = '') =>
    html`<tr><td class="fin-footer-name">${name}</td>${totalCells(buy, w, cur, note)}</tr>`;
  const comparable = basis.partial && basis.costBasis != null;
  if (!severalSections && !comparable) return '';
  return html`
    <div class="tw space-top-125">
      <table class="dt dt-sum" aria-label="${tRaw('finance.grand.total')}">
        <thead><tr><th><span class="vh">${tRaw('finance.area')}</span></th><th>${tRaw('finance.col.purchase')}</th><th>${tRaw('finance.grand.value')}</th></tr></thead>
        <tbody>${comparable ? row(tRaw('finance.comparable', { n: basis.valued, of: basis.total }), basis.costBasis ?? 0, basis.marketValue) : ''}</tbody>
        ${severalSections ? html`<tfoot>${row(tRaw('finance.grand.total'), purchase.all, value.all, basis.withoutMarket > 0 ? tRaw('finance.without_n', { n: basis.withoutMarket }) : '')}</tfoot>` : ''}
      </table>
      ${comparable ? html`<p class="fin-footnote">${tRaw('finance.comparable_hint')}</p>` : ''}
    </div>`;
}

/**
 * The purchase price column shows the row's purchase total (the server's purchase_total), so the sum
 * below it can be checked against the column; the unit price shows as "each …" underneath when quantity > 1.
 * @param {number | null | undefined} unit
 * @param {number | null | undefined} total
 * @param {unknown} qty
 * @param {string} cur
 * @param {{ original_purchase_total?: number, purchase_currency?: string, price_estimated?: boolean } | null} [acq]
 */
function purchaseCell(unit, total, qty, cur, acq) {
  const amount = purchaseAmount(unit, total, qty, cur, acq);
  return acq?.price_estimated ? estimatedPurchase(amount) : amount;
}

/**
 * @param {number | null | undefined} unit @param {number | null | undefined} total @param {unknown} qty
 * @param {string} cur @param {{ original_purchase_total?: number, purchase_currency?: string } | null} [acq]
 */
function purchaseAmount(unit, total, qty, cur, acq) {
  // In a foreign currency with no rate the price doesn't count towards the total, but is still shown: a
  // dash would mean "unknown".
  if (total == null && acq?.original_purchase_total != null)
    return html`${fmtMoney(acq.original_purchase_total, acq.purchase_currency)}<span class="fin-per">${tRaw('finance.not_converted')}</span>`;
  if (total == null || unit == null) return html`<span class="text-mut">—</span>`;
  if ((parseInt(String(qty), 10) || 1) <= 1) return fmtMoney(total, cur);
  return html`${fmtMoney(total, cur)}<span class="fin-per">${tRaw('finance.per', { price: fmtMoney(unit, cur) })}</span>`;
}

/** What the "status" column's symbols mean; one entry per line without a break, otherwise "⚠" stood alone
 * at the end of the line. */
export function legend() {
  const entry = (
    /** @type {string} */ cls,
    /** @type {import('./escaping.js').Markup | string} */ symbol,
    /** @type {string} */ text,
  ) =>
    html`<span class="legend-entry"><span class="legend-char pst ${cls}" aria-hidden="true">${symbol}</span> ${text}</span>`;
  return html`<p class="fin-legend"><span>${tRaw('finance.legend.title')}</span>${entry('pst-ok', ico('ok'), tRaw('finance.legend.ok'))}<span aria-hidden="true">·</span>${entry('pst-empty', '–', tRaw('finance.legend.missing'))}<span aria-hidden="true">·</span>${entry('pst-err', ico('warning'), tRaw('finance.legend.error'))}<span>${tRaw('finance.legend.text')}</span></p>`;
}

/**
 * A totals row's cells: purchase total and market value, under the like-named columns. On a phone both
 * carry their own label (data-short).
 * @param {number} buy
 * @param {number} value
 * @param {string} cur
 */
export function totalCells(buy, value, cur, note = '') {
  const k = html`<td class="price-total fin-footer-value" data-short="${t('finance.col.purchase')}">${fmtMoney(buy, cur)}</td>`;
  const w = html`<td class="price-total fin-footer-value" data-short="${t('finance.grand.value')}">${value > 0 ? html`${fmtN(value, cur)}${note ? html`<span class="fin-per">${note}</span>` : ''}` : noValue()}</td>`;
  return html`${k}${w}`;
}
