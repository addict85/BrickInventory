// Finances: valuation, profit & loss, and the value development of the collection.
import { subscribe } from '../../core/events.js';
import { loadDisplay, listLoadError } from '../../components/components.js';
import { registerActions } from '../../core/registry.js';
import { colorName, t, tRaw } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { emptyState, reportHits, ico, G, queryAll, setHtml } from '../../generic/dom.js';
import { scopeQuery } from '../../components/account-filter.js';
import { hasCurve, onSnapshot, overviewQuery, showChart, showChartFailure } from '../../components/value-curve.js';
import { showAccessHint, showMetrics } from '../../components/finance-metrics.js';
import { legend, pmRows, setRow, totalCells, totalsTable } from '../../components/finance-rows.js';
import { viewState } from '../../core/view-state.js';
import { registerView } from '../../core/view-hooks.js';
/** @typedef {import('../../components/finance-rows.js').RowContext} RowContext */
/** @typedef {import('../../components/finance-rows.js').ValuedSet} ValuedSet */

onSnapshot(showMetrics);

/** Placeholder for a metric while it loads — "—" would mean "no value". */
const VALUE_SKELETON = html`<span class="skeleton-row skeleton-value" aria-hidden="true"></span>`;
/** All metrics load the same way: skeleton instead of "—", including profit/loss. */
const METRICS = ['fin-cost-basis', 'fin-value', 'fin-total-pnl', 'fin-paid', 'portfolio-current'];

// Fixed column widths (colgroup, table-layout:fixed): the parts and minifigs tables' price columns then
// line up exactly under the sets table's, and the numbers can be compared top to bottom.
const PM_COLGROUP = html`<colgroup>
    <col class="sp-60"><col class="sp-325 fin-k-name"><col class="sp-70 fin-k-extra"><col class="sp-100 fin-k-extra"><col class="sp-110"><col class="sp-110"><col class="sp-90"><col class="sp-55">
  </colgroup>`;
function pmTableHead() {
  return html`<thead><tr><th><span class="vh">${tRaw('col.image')}</span></th><th>${tRaw('col.name')}</th><th class="number">${tRaw('detail.qty')}</th><th>${tRaw('detail.added')}</th>${priceHeads()}<th title="${t('finance.price_status')}"><span aria-hidden="true">${tRaw('finance.price_status_short')}</span><span class="vh">${t('finance.price_status')}</span></th></tr></thead>`;
}

/** Purchases without a price: the purchase sum leaves them out, so its label says how many.
 * @param {{ purchase_price?: number | string | null, acquisitions?: { purchase_price?: number | string | null }[] | null }[]} items */
function withoutPurchase(items) {
  return items.reduce((n, it) => {
    const acqs = it.acquisitions || [];
    if (acqs.length) return n + acqs.filter(a => a.purchase_price == null).length;
    return n + (it.purchase_price == null ? 1 : 0);
  }, 0);
}
/** @param {number} n purchases without a price */
const sumLabel = n => (n ? tRaw('finance.sum_without_purchase', { n }) : tRaw('finance.sum'));

/** Section of manually recorded parts or minifigs; empty without entries.
 * @param {{ kind: string, title: string, symbol: string, rows: import('../../core/escaping.js').Markup, count: number, purchase: number, value: number, cur: string, withoutPrice: number }} o */
function manualSection(o) {
  if (!o.count) return '';
  const foot = html`<tfoot><tr><td colspan="4" class="fin-footer-l">${sumLabel(o.withoutPrice)}</td>${totalCells(o.purchase, o.value, o.cur)}<td colspan="2"></td></tr></tfoot>`;
  return html`
    <div class="tw space-top-125" data-fin-kind="${o.kind}" tabindex="0" role="region" aria-label="${o.title}">
      <h2 class="ctitle fin-section">${ico(o.symbol)} ${o.title}</h2>
      <table class="dt dt-fin" aria-label="${o.title}">${PM_COLGROUP}${pmTableHead()}<tbody>${o.rows}</tbody>${foot}</table>
    </div>`;
}

/** @param {import('../../core/escaping.js').Markup} rows @param {{ sets: number }} purchase @param {{ sets: number }} value @param {string} cur @param {number} withoutPrice */
function setsTable(rows, purchase, value, cur, withoutPrice) {
  return html`<div class="tw" data-fin-kind="sets" tabindex="0" role="region" aria-label="${t('finance.filter.sets')}"><h2 class="ctitle fin-section">${ico('set')} ${tRaw('finance.filter.sets')}</h2><table class="dt dt-fin" aria-label="${tRaw('finance.filter.sets')}"><colgroup><col class="sp-60"><col class="sp-90 fin-k-extra"><col class="sp-235 fin-k-name"><col class="sp-70 fin-k-extra"><col class="sp-100 fin-k-extra"><col class="sp-110"><col class="sp-110"><col class="sp-90"><col class="sp-55"></colgroup><thead><tr><th><span class="vh">${tRaw('col.image')}</span></th><th>${tRaw('col.nr')}</th><th${sortState('name', true)}>${sortButton('name', true, tRaw('col.name'))}</th><th class="number">${tRaw('detail.qty')}</th><th>${tRaw('detail.added')}</th>${priceHeads(true)}<th title="${t('finance.price_status')}"><span aria-hidden="true">${tRaw('finance.price_status_short')}</span><span class="vh">${t('finance.price_status')}</span></th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="5" class="fin-footer-l">${sumLabel(withoutPrice)}</td>${totalCells(purchase.sets, value.sets, cur)}<td colspan="2"></td></tr></tfoot></table></div>${legend()}`;
}

/** Placeholder while loading; an existing table stays put. @returns {boolean} whether a table was already there */
function financeLoading() {
  const hadTable = !!G('fin-tbl').querySelector('table');
  if (!hadTable) setHtml(G('fin-tbl'), loadDisplay(tRaw('finance.fetch_prices')));
  G('fin-sum').hidden = false;
  if (!G('fin-sum').dataset.loaded) {
    G('fin-sum').setAttribute('aria-busy', 'true');
    for (const id of METRICS) setHtml(G(id), VALUE_SKELETON);
  }
  // A previous error does not linger while reloading.
  const chart = G('portfolio-chart');
  if (chart?.querySelector('.error-state')) setHtml(chart, loadDisplay(tRaw('common.loading'), { small: true }));
  return hadTable;
}

/** Load failure: reason and "retry" once, at the top of the chart box; cards with no number are dropped
 * (five "—"s above the message looked like an empty collection). @param {Parameters<typeof listLoadError>[1]} d
 * @param {boolean} hadTable @returns {boolean} true if it was an error */
function financeFailed(d, hadTable) {
  const inBox = !hadTable && !hasCurve();
  const target = G(inBox ? 'portfolio-chart' : 'fin-tbl');
  const title = tRaw('finance.error_title');
  if (!listLoadError(target, d, { again: 'loadFinance', keep: hadTable, title: title })) return false;
  if (inBox) {
    setHtml(G('fin-tbl'), '');
    // loadPortfolioChart() frees them again as soon as a history is there.
    for (const b of document.querySelectorAll('.period-choice .period-btn')) b.setAttribute('disabled', '');
    filterEnabled(false);
  }
  if (!G('fin-sum').dataset.loaded) {
    G('fin-sum').removeAttribute('aria-busy');
    G('fin-sum').hidden = true;
    G('portfolio-current').textContent = '—';
  }
  return true;
}

/** Without a list, chips and search filter nothing; usable, they would look as if there was something
 * to filter. Disabled alone they would still look like controls, so the class also hides the period
 * picker. @param {boolean} enabled */
function filterEnabled(enabled) {
  for (const el of queryAll('#fin-filter button, #fin-search')) {
    /** @type {HTMLButtonElement} */ (el).disabled = !enabled;
  }
  G('tab-finance')?.classList.toggle('finances-error', !enabled);
}

/** @typedef {{ withoutMarket: number, partial: boolean, valued: number, total: number, costBasis: number | null, marketValue: number }} FinBasis */

/** The sections' sums and the grand total, as the overview sends them; the rows come from the valuations.
 * @param {import('../../components/finance-metrics.js').Overview} o */
function sumsFrom(o) {
  const s = o.sections;
  return {
    purchase: { sets: s.sets.purchase, parts: s.parts.purchase, figs: s.figs.purchase, all: o.cards.total_paid },
    value: { sets: s.sets.value, parts: s.parts.value, figs: s.figs.value, all: o.cards.total_market_value },
    basis: {
      withoutMarket: o.positions.without_market_price,
      partial: o.cards.value_partial || o.cards.cost_partial,
      valued: o.positions.valued,
      total: o.positions.total,
      costBasis: o.cards.cost_basis,
      marketValue: o.cards.market_value,
    },
  };
}

export async function loadFinance() {
  const hadTable = financeLoading();
  // All with the same account filter — otherwise a total from one scope would sit next to a listing from
  // another. The rows come from the valuations, every number above and below them from ONE snapshot.
  const [d, partsVal, figsVal, overview] = await Promise.all([
    api('GET', `/v2/finance/valuation${scopeQuery('finance')}`),
    api('GET', `/v2/finance/parts-valuation${scopeQuery('finance')}`),
    api('GET', `/v2/finance/minifigs-valuation${scopeQuery('finance')}`),
    api('GET', `/v2/finance/overview?${overviewQuery()}`),
  ]);
  if (financeFailed(d, hadTable) || !d?.success) return;
  if (!overview.success) {
    if (overview.status === 401) return;
    showChartFailure(overview);
    return;
  }
  filterEnabled(true);
  const cur = d.currency;
  const partsItems = partsVal.success ? partsVal.parts : [];
  const figsItems = figsVal.success ? figsVal.figs : [];
  const allRows = [...(d.sets || []), ...partsItems, ...figsItems];
  const multiAccount = new Set(allRows.flatMap(z => (z.owners || []).map(o => o.id))).size > 1;
  showMetrics(overview);
  showAccessHint(d.sets.some(s => s.error_code === 'no_bricklink_access'));
  showChart(overview);
  const empty = !d.sets.length && !partsItems.length && !figsItems.length;
  G('tab-finance')?.classList.toggle('finances-empty', empty);
  // Purchase sums and price range of nothing only repeat zeros.
  G('fin-more').hidden = empty;
  // Nothing recorded: an empty state instead of tables reporting "price missing" five times over.
  if (empty) {
    setHtml(
      G('fin-tbl'),
      emptyState({
        ico: 'finances',
        title: tRaw('finance.empty'),
        text: tRaw('finance.empty_text'),
        button: { text: tRaw('gallery.add.title'), click: 'openCapture', arg: 'set' },
      }),
    );
    return;
  }
  // If the price is missing for most sets, that's an outage, not an isolated case: neutral instead of red.
  const errorRows = d.sets.filter(s => s.error).length;
  /** @type {RowContext} */
  const ctx = { cur, severalAccounts: multiAccount, errorNeutral: errorRows >= 3 && errorRows * 2 >= d.sets.length };
  financesState.loaded = { sets: d.sets, parts: partsItems, figs: figsItems, ...sumsFrom(overview), cur, ctx };
  renderFinanceTables();
}

/**
 * The price columns' headers. They do not wrap: "Profit/Loss" shows abbreviated, with the full name in
 * the title and for screen readers.
 */
function priceHeads(sortable = false) {
  const short = (/** @type {string} */ long, /** @type {string} */ shortTxt) =>
    html`<th class="number" title="${tRaw(long)}"${sortState('guv', sortable)}>${sortButton('guv', sortable, html`<span aria-hidden="true">${shortTxt}</span><span class="vh">${tRaw(long)}</span>`)}</th>`;
  return html`${html`<th class="number"${sortState('purchase', sortable)}>${sortButton('purchase', sortable, tRaw('finance.col.purchase'))}</th>`}${html`<th class="number"${sortState('value', sortable)}>${sortButton('value', sortable, tRaw('finance.grand.value'))}</th>`}${short('finance.total_pnl', tRaw('finance.pnl_short'))}`;
}

// ── Many items: search, sort, in blocks ──────────────────────────
// 1,500 sets produced 1,578 rows all at once (101,738 px, 51,000 nodes). Shown in blocks instead; search
// and sort act on all items, the totals keep describing the whole inventory.
const FIN_BLOCK = 100;
const financesState = viewState(() => ({
  search: '',
  limit: FIN_BLOCK,
  /** @type {{ field: string, ab: boolean }} */
  sort: { field: '', ab: false },
  /** @type {null | { sets: ValuedSet[], parts: import('../../../../frontend-types/contract').PartsValuationResponse['parts'], figs: import('../../../../frontend-types/contract').FigsValuationResponse['figs'], purchase: { sets: number, parts: number, figs: number, all: number }, value: { sets: number, parts: number, figs: number, all: number }, cur: string, basis: FinBasis, ctx: RowContext }} */
  loaded: null,
  /** @type {IntersectionObserver | null} */
  observer: null,
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  searchTimer: undefined,
}));

/** @param {string} field @param {boolean} on */
function sortState(field, on) {
  if (!on) return '';
  return html` aria-sort="${financesState.sort.field === field ? (financesState.sort.ab ? 'descending' : 'ascending') : 'none'}"`;
}
/** @param {string} field @param {boolean} on @param {import('../../core/escaping.js').Markup | string} content */
function sortButton(field, on, content) {
  return on
    ? html`<button type="button" class="sort-button" data-click="finSort" data-arg="${field}">${content}</button>`
    : content;
}

/** @param {ValuedSet} s @returns {number | string} */
function sortValue(s) {
  const f = financesState.sort.field;
  if (f === 'name') return String(s.name || s.set_number).toLocaleLowerCase();
  if (f === 'purchase') return (Number(s.purchase_price) || 0) * (s.quantity || 1);
  if (f === 'value') return Number(s.value_total) || 0;
  return Number(s.pnl_percent ?? -Infinity);
}

/** Tables from the current state: search, sort and the block limit. */
function renderFinanceTables() {
  const st = financesState.loaded;
  if (!st) return;
  const q = financesState.search.toLocaleLowerCase();
  const matches = (/** @type {unknown[]} */ ...fields) =>
    !q ||
    fields.some(f =>
      String(f ?? '')
        .toLocaleLowerCase()
        .includes(q),
    );
  const sets = st.sets.filter(s => matches(s.name, s.set_number));
  if (financesState.sort.field)
    sets.sort((a, b) => {
      const x = sortValue(a),
        y = sortValue(b);
      const r = x < y ? -1 : x > y ? 1 : 0;
      return financesState.sort.ab ? -r : r;
    });
  const parts = st.parts.filter(p => matches(p.part_name, p.part_number, p.color_name));
  const figs = st.figs.filter(f => matches(f.fig_name, f.fig_number));
  const setRows = sets.flatMap(s => {
    const acqs = s.acquisitions || [];
    return acqs.length <= 1 ? [setRow(s, acqs[0] || null, st.ctx)] : acqs.map(a => setRow(s, a, st.ctx));
  });
  const manLimit = Math.round(financesState.limit / 2);
  const partsRows = parts
    .slice(0, manLimit)
    .map(p =>
      pmRows(
        p,
        html`${p.part_name || p.part_number}${p.color_name ? html` <span class="text-mut text-1">(${colorName(p.color_name)})</span>` : ''}`,
        st.ctx,
      ),
    );
  const figsRows = figs.slice(0, manLimit).map(f => pmRows(f, html`${f.fig_name || f.fig_number}`, st.ctx));
  const rest =
    Math.max(0, setRows.length - financesState.limit) +
    Math.max(0, parts.length - manLimit) +
    Math.max(0, figs.length - manLimit);
  const more = rest ? html`<div class="load-dot" id="fin-sentinel" aria-hidden="true"></div>` : '';
  const noHits =
    q && !setRows.length && !parts.length && !figs.length
      ? html`<p class="text-mut">${tRaw('common.no_hits', { query: financesState.search })}</p>`
      : '';
  setHtml(
    G('fin-tbl'),
    html`${noHits}${setsTable(joinHtml(setRows.slice(0, financesState.limit)), st.purchase, st.value, st.cur, withoutPurchase(st.sets))}${manualSection(
      {
        kind: 'parts',
        title: tRaw('parts.manual_section'),
        symbol: 'part',
        rows: joinHtml(partsRows),
        count: parts.length,
        purchase: st.purchase.parts,
        value: st.value.parts,
        cur: st.cur,
        withoutPrice: withoutPurchase(st.parts),
      },
    )}${manualSection({
      kind: 'figs',
      title: tRaw('finance.figs_section'),
      symbol: 'minifig',
      rows: joinHtml(figsRows),
      count: figs.length,
      purchase: st.purchase.figs,
      value: st.value.figs,
      cur: st.cur,
      withoutPrice: withoutPurchase(st.figs),
    })}${more}${totalsTable(st.purchase, st.value, st.cur, st.basis, [sets.length, parts.length, figs.length].filter(n => n > 0).length > 1)}`,
  );
  if (q) reportHits(tRaw('match.entries', { n: sets.length + parts.length + figs.length }));
  // The filter survives the redraw; otherwise the chips would show a selection the table no longer has.
  finFilterApply();
  finSentinelBind();
}

/** As in the catalog: when the table's end comes into view, the next block follows. The marker is
 * recreated on every redraw; a new observer reports right away whether it is already visible (tall windows). */
function finSentinelBind() {
  financesState.observer?.disconnect();
  const s = G('fin-sentinel');
  if (!s) return;
  if (typeof IntersectionObserver === 'function') {
    financesState.observer = new IntersectionObserver(
      es => {
        if (es.some(e => e.isIntersecting)) finMore();
      },
      { rootMargin: '600px' },
    );
    financesState.observer.observe(s);
  } else {
    // Without an observer there is no scrolling to track: better to show everything than leave rows
    // unreachable.
    financesState.limit = Infinity;
    renderFinanceTables();
  }
}

/** @this {HTMLInputElement} */
function finSearch() {
  const value = this.value.trim();
  clearTimeout(financesState.searchTimer);
  financesState.searchTimer = setTimeout(() => {
    financesState.search = value;
    financesState.limit = FIN_BLOCK;
    renderFinanceTables();
  }, 200);
}
/** @param {string} field */
function finSort(field) {
  financesState.sort = {
    field: field,
    ab: financesState.sort.field === field ? !financesState.sort.ab : field !== 'name',
  };
  renderFinanceTables();
  /** @type {HTMLElement | null} */ (
    document.querySelector(`#fin-tbl [data-click="finSort"][data-arg="${field}"]`)
  )?.focus();
}
function finMore() {
  financesState.limit += FIN_BLOCK;
  renderFinanceTables();
}
// Category filter like in the Android app; empty selection means all. Filtering hides rather than
// re-renders: the totals describe the inventory, not the selection, and should stay put.
const finCategories = new Set();

/**
 * Does the tab show this row kind? Empty selection means all.
 * @param {string} kind
 */
function finShows(kind) {
  return finCategories.size === 0 || finCategories.has(kind);
}

/** Show/hide sections and update the chips. */
function finFilterApply() {
  queryAll('#fin-tbl [data-fin-kind]').forEach(el => {
    el.hidden = !finShows(el.dataset.finKind ?? '');
  });
  queryAll('#fin-filter button').forEach(b => {
    const kind = b.dataset.kind;
    const on = kind ? finCategories.has(kind) : finCategories.size === 0;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

/**
 * A chip was clicked.
 *
 * "all" clears the selection; the other three toggle their row kind on and off individually. Deselecting
 * the last kind leads to the empty set — which again means ALL. A view that stayed empty after
 * deselecting would not be a filter, but an empty page.
 * @param {string} kind
 */
function finFilter(kind) {
  if (kind === 'all') finCategories.clear();
  else if (finCategories.has(kind)) finCategories.delete(kind);
  else finCategories.add(kind);
  finFilterApply();
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
registerActions({
  loadFinance,
  finSearch,
  finSort,
  finFilter,
});

// Opening the view loads the part first (view-hooks.js); an emit before that finds no open finances to reload.
registerView('finance', { open: () => loadFinance() });
subscribe('financesLoad', () => loadFinance());
