// Finances: the cards above the table, the note on what they cover and today's price range — exactly as
// /v2/finance/overview sends them. The server decides the basis; this file only formats.
import { pnlBadge } from './components.js';
import { tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { ico, G, setHtml } from '../generic/dom.js';
import { fmtDate, fmtMoney, fmtN } from '../generic/format.js';
import { loggedInAccount } from '../core/state.js';

/** @typedef {import('../../../frontend-types/api').ApiSuccess<'GET', '/v2/finance/overview'>} Overview */

/** A short title; what "valued" means is in the tooltip, in full in the row below the cards.
 * @param {HTMLElement} el @param {string} title @param {boolean} withHelp */
function titleWithHelp(el, title, withHelp) {
  el.textContent = title;
  if (withHelp) el.title = tRaw('finance.stat.valued_help');
  else el.removeAttribute('title');
}

/** @param {Overview} o */
function showCostCard(o) {
  const c = o.cards;
  titleWithHelp(
    G('fin-cost-basis-title'),
    tRaw(c.cost_partial ? 'finance.stat.purchase_basis' : 'finance.stat.purchase'),
    c.cost_partial,
  );
  G('fin-cost-basis').textContent = fmtMoney(c.cost_basis, o.currency);
  G('fin-cost-basis-sub').textContent = tRaw('finance.stat.purchase_hint');
}

/** The one headline value: everything with a market price, as in the app. The comparable part
 * belongs to the P&L card, which computes with it. Without a value the card says how many
 * positions lack a market price instead of "—". @param {Overview} o */
function showValueCard(o) {
  const c = o.cards;
  titleWithHelp(G('fin-value-title'), tRaw('finance.stat.value'), false);
  if (c.total_market_value > 0) {
    G('fin-value').textContent = fmtN(c.total_market_value, o.currency);
    const missing = o.positions.without_market_price;
    G('fin-value-sub').textContent =
      missing > 0
        ? `${tRaw('finance.stat.value_hint')} · ${tRaw('finance.stat.value_without', { n: missing })}`
        : tRaw('finance.stat.value_hint');
    return;
  }
  const missing = o.positions.without_market_price;
  if (missing > 0)
    setHtml(G('fin-value'), html`<span class="fval-hint">${tRaw('finance.price_missing_n', { n: missing })}</span>`);
  else G('fin-value').textContent = '—';
  G('fin-value-sub').textContent = '';
}

/** @param {Overview} o */
function showPnlCard(o) {
  const c = o.cards;
  if (c.pnl_percent == null || c.pnl_amount == null) {
    G('fin-total-pnl').textContent = '—';
    G('fin-pnl-sub').textContent = tRaw('finance.pnl_needs_prices');
    return;
  }
  setHtml(G('fin-total-pnl'), pnlBadge(c.pnl_percent));
  const b = c.pnl_amount;
  const vs = tRaw('finance.pnl_vs_purchase', { amount: `${b >= 0 ? '+' : '−'}${fmtN(Math.abs(b), o.currency)}` });
  // Only positions with both prices compare; saying how many keeps the percentage from reading
  // as the result of the whole collection.
  const partial = c.value_partial || c.cost_partial;
  G('fin-pnl-sub').textContent = partial
    ? `${vs} · ${tRaw('finance.comparable', { n: o.positions.valued, of: o.positions.total })}`
    : vs;
  G('fin-stat-pnl').title = partial ? tRaw('finance.stat.valued_help') : '';
}

/** Everything that was paid, also for positions without a market price. @param {Overview} o */
function showPaidCard(o) {
  // A sum the server computed is known even at zero: "CHF 0.00", not the dash for "unknown".
  G('fin-paid').textContent = fmtMoney(o.cards.total_paid, o.currency);
  const foreign = o.positions.foreign_currency_purchases;
  G('fin-paid-sub').textContent =
    foreign > 0 ? tRaw('finance.foreign_currency_n', { n: foreign }) : tRaw('finance.stat.paid_hint');
}

/** Without BrickLink access no market price ever comes: say so under the value card, and how to change
 * it — admins enter the access, everyone else asks one. @param {boolean} withoutAccess */
export function showAccessHint(withoutAccess) {
  const el = G('fin-access-hint');
  if (!el) return;
  el.hidden = !withoutAccess;
  if (!withoutAccess) return;
  setHtml(
    el,
    loggedInAccount?.isAdmin
      ? html`${tRaw('finance.no_access')}<br><button type="button" class="btn bs btn-sm space-top-05 access-enter" data-click="openBricklinkSettings">${tRaw('finance.no_access_enter')}</button>`
      : html`${tRaw('finance.no_access')} ${tRaw('finance.no_access_ask')}`,
  );
}

/** The cards, the note and the price range, from one snapshot. @param {Overview} o */
export function showMetrics(o) {
  G('fin-sum').dataset.loaded = '1';
  G('fin-sum').removeAttribute('aria-busy');
  showCostCard(o);
  showValueCard(o);
  showPnlCard(o);
  showPaidCard(o);
  showBasisNote(o);
  showPriceRange(o);
}

/** What the basis leaves out, as short phrases. @param {Overview} o */
function basisParts(o) {
  const p = o.positions,
    cur = o.currency;
  const parts = [];
  if (p.without_market_price > 0)
    parts.push(
      tRaw('finance.basis.without_market', {
        n: p.without_market_price,
        amount: fmtN(o.excluded.without_market_price_cost, cur),
      }),
    );
  if (p.without_purchase_price > 0)
    parts.push(
      tRaw('finance.basis.without_purchase', {
        n: p.without_purchase_price,
        amount: fmtN(o.excluded.without_purchase_price_value, cur),
      }),
    );
  // Estimated purchase prices count towards the total but aren't paid: that number belongs next to the result.
  if (p.estimated_purchase_prices > 0) parts.push(tRaw('finance.basis.estimated', { n: p.estimated_purchase_prices }));
  return parts;
}

/** @param {Overview} o */
function showBasisNote(o) {
  const row = G('fin-basis');
  if (!row) return;
  const parts = basisParts(o);
  if (!(o.positions.valued > 0) || !parts.length) {
    row.hidden = true;
    row.textContent = '';
    return;
  }
  row.hidden = false;
  setHtml(
    row,
    html`${ico('info')}<span><strong>${tRaw('finance.basis.computed', { n: o.positions.valued, of: o.positions.total })}</strong> ${parts.join(' · ')}</span>`,
  );
}

/** Lowest, average and highest market value of the same positions as the cards. @param {Overview} o */
function showPriceRange(o) {
  const el = G('fin-range');
  if (!el) return;
  const r = o.price_range;
  if (!r || !(r.avg > 0)) {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.hidden = false;
  const column = (/** @type {string} */ key, /** @type {number} */ v) =>
    html`<div class="fin-range-col"><span class="fin-range-lbl">${tRaw(key)}</span><span class="fin-range-val">${fmtN(v, o.currency)}</span></div>`;
  setHtml(
    el,
    html`<h3 id="fin-range-title" class="fin-range-title">${tRaw('finance.price_range.title')}</h3><div class="fin-range-cols">${column('finance.price_range.min', r.min)}${column('finance.price_range.avg', r.avg)}${column('finance.price_range.max', r.max)}</div>${o.prices_oldest_at ? html`<p class="fin-range-age">${tRaw('finance.prices_oldest', { date: fmtDate(o.prices_oldest_at) })}</p>` : ''}`,
  );
}
