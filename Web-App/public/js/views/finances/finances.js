// Finances: valuation, profit & loss, and the value development of the collection.
import { subscribe } from '../../core/events.js';
import { loadDisplay, listLoadError } from '../../components/components.js';
import { registerActions } from '../../core/registry.js';
import { colorName, t, tRaw } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
import { emptyState, reportHits, ico, G, queryAll, queryOne, setHtml } from '../../generic/dom.js';
import { WINDOW_FROM, windowRows } from '../../components/windowed-rows.js';
import { hasCurve, onSnapshot, showChart, showChartFailure } from '../../components/value-curve.js';
import { showAccessHint, showMetrics } from '../../components/finance-metrics.js';
import { legend, pmRows, setRow, totalCells, totalsTable } from '../../components/finance-rows.js';
import { viewState } from '../../core/view-state.js';
import { registerView } from '../../core/view-hooks.js';
import { financeRequests, sumsFrom } from './finance-requests.js';
import { mountView } from '../../generic/templates.js';
import financesTemplate from '../../../../views/finances/finances.html';

mountView(financesTemplate);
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
  return html`<thead><tr><th><span class="vh">${tRaw('col.image')}</span></th><th>${tRaw('col.name')}</th><th class="number">${tRaw('detail.qty')}</th><th>${tRaw('detail.added')}</th>${priceHeads()}<th>${shortHead('finance.price_status', 'finance.price_status_short')}</th></tr></thead>`;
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

/** Section of manually recorded parts or minifigs, rows drawn by its window; empty without entries.
 * @param {{ kind: string, title: string, symbol: string, count: number, purchase: number, value: number, cur: string, withoutPrice: number }} o */
function manualSection(o) {
  if (!o.count) return '';
  const foot = html`<tfoot><tr><td colspan="4" class="fin-footer-l">${sumLabel(o.withoutPrice)}</td>${totalCells(o.purchase, o.value, o.cur)}<td colspan="2"></td></tr></tfoot>`;
  return html`
    <div class="tw space-top-125" data-fin-kind="${o.kind}" tabindex="0" role="region" aria-label="${o.title}">
      <h2 class="ctitle fin-section">${ico(o.symbol)} ${o.title}</h2>
      <table class="dt dt-fin" aria-label="${o.title}">${PM_COLGROUP}${pmTableHead()}<tbody></tbody>${foot}</table>
    </div>`;
}

/** The sets table, rows drawn by its window. @param {{ sets: number }} purchase @param {{ sets: number }} value @param {string} cur @param {number} withoutPrice */
function setsTable(purchase, value, cur, withoutPrice) {
  return html`<div class="tw" data-fin-kind="sets" tabindex="0" role="region" aria-label="${t('finance.filter.sets')}"><h2 class="ctitle fin-section">${ico('set')} ${tRaw('finance.filter.sets')}</h2><table class="dt dt-fin" aria-label="${tRaw('finance.filter.sets')}"><colgroup><col class="sp-60"><col class="sp-90 fin-k-extra"><col class="sp-235 fin-k-name"><col class="sp-70 fin-k-extra"><col class="sp-100 fin-k-extra"><col class="sp-110"><col class="sp-110"><col class="sp-90"><col class="sp-55"></colgroup><thead><tr><th><span class="vh">${tRaw('col.image')}</span></th><th>${tRaw('col.nr')}</th><th${sortState('name', true)}>${sortButton('name', true, tRaw('col.name'))}</th><th class="number">${tRaw('detail.qty')}</th><th>${tRaw('detail.added')}</th>${priceHeads(true)}<th>${shortHead('finance.price_status', 'finance.price_status_short')}</th></tr></thead><tbody></tbody><tfoot><tr><td colspan="5" class="fin-footer-l">${sumLabel(withoutPrice)}</td>${totalCells(purchase.sets, value.sets, cur)}<td colspan="2"></td></tr></tfoot></table></div>${legend()}`;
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

/** Reason and "retry" once; cards without a number go (five "—" looked like an empty collection).
 * @param {Parameters<typeof listLoadError>[1]} d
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

/** Without a list there is nothing to filter, so the controls hide. @param {boolean} enabled */
function filterEnabled(enabled) {
  for (const el of queryAll('#fin-filter button, #fin-search')) {
    /** @type {HTMLButtonElement} */ (el).disabled = !enabled;
  }
  G('tab-finance')?.classList.toggle('finances-error', !enabled);
}

/** @typedef {{ withoutMarket: number, partial: boolean, valued: number, total: number, costBasis: number | null, marketValue: number }} FinBasis */

async function loadFinance() {
  const hadTable = financeLoading();
  // All with the same account filter — otherwise a total from one scope would sit next to a listing from
  // another. The rows come from the valuations, every number above and below them from ONE snapshot.
  const { d, overview, parts: partsItems, figs: figsItems } = await financeRequests();
  if (financeFailed(d, hadTable) || !d?.success) return;
  if (!overview.success) {
    if (overview.status === 401) return;
    showChartFailure(overview);
    return;
  }
  filterEnabled(true);
  const cur = d.currency;
  const allRows = [...(d.sets || []), ...partsItems, ...figsItems];
  const multiAccount = new Set(allRows.flatMap(row => (row.owners || []).map(o => o.id))).size > 1;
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
  const short = (/** @type {string} */ long, /** @type {string} */ shortKey) =>
    html`<th class="number"${sortState('guv', sortable)}>${sortButton('guv', sortable, shortHead(long, shortKey))}</th>`;
  return html`${html`<th class="number"${sortState('purchase', sortable)}>${sortButton('purchase', sortable, tRaw('finance.col.purchase'))}</th>`}${html`<th class="number"${sortState('value', sortable)}>${sortButton('value', sortable, tRaw('finance.grand.value'))}</th>`}${short('finance.total_pnl', 'finance.pnl_short')}`;
}

/**
 * A short column name: <abbr> carries the long one as a tooltip for the eye, the hidden span names it for
 * screen readers, which would otherwise spell out "G/V". The legend below the table spells both out for touch.
 * @param {string} long @param {string} shortKey
 */
function shortHead(long, shortKey) {
  return html`<abbr title="${tRaw(long)}" aria-hidden="true">${tRaw(shortKey)}</abbr><span class="vh">${tRaw(long)}</span>`;
}

// 1,500 sets were 51,000 nodes: each table draws only the rows near the visible band
// (components/windowed-rows.js); search, sort and totals still cover everything.
const financesState = viewState(() => ({
  search: '',
  /** "Alle anzeigen" was chosen: every row drawn until the next search. */
  all: false,
  /** @type {{ field: string, ab: boolean }} */
  sort: { field: '', ab: false },
  /** @type {null | { sets: ValuedSet[], parts: import('../../../../frontend-types/contract').PartsValuationResponse['parts'], figs: import('../../../../frontend-types/contract').FigsValuationResponse['figs'], purchase: { sets: number, parts: number, figs: number, all: number }, value: { sets: number, parts: number, figs: number, all: number }, cur: string, basis: FinBasis, ctx: RowContext }} */
  loaded: null,
  /** The tables' windows, one per drawn kind. @type {import('../../components/windowed-rows.js').Windowed[]} */
  windows: [],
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

/** The entries search and sort leave, over everything loaded. @param {NonNullable<typeof financesState.loaded>} st */
function financeView(st) {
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
  return {
    sets,
    parts: st.parts.filter(p => matches(p.part_name, p.part_number, p.color_name)),
    figs: st.figs.filter(f => matches(f.fig_name, f.fig_number)),
  };
}

/** The rows of each kind: an entry with several purchases draws one row per purchase. */
function kinds(
  /** @type {NonNullable<typeof financesState.loaded>} */ st,
  /** @type {ReturnType<typeof financeView>} */ v,
) {
  const purchases = (/** @type {{ acquisitions?: unknown[] | null }} */ it) =>
    Math.max(1, it.acquisitions?.length ?? 0);
  return {
    sets: {
      count: v.sets.length,
      rowsOf: (/** @type {number} */ i) => purchases(/** @type {ValuedSet} */ (v.sets[i])),
      render: (/** @type {number} */ a, /** @type {number} */ b) =>
        joinHtml(
          v.sets.slice(a, b).flatMap(s => {
            const acqs = s.acquisitions || [];
            return acqs.length <= 1 ? [setRow(s, acqs[0] || null, st.ctx)] : acqs.map(q => setRow(s, q, st.ctx));
          }),
        ),
    },
    parts: {
      count: v.parts.length,
      rowsOf: (/** @type {number} */ i) => purchases(/** @type {{ acquisitions?: unknown[] }} */ (v.parts[i])),
      render: (/** @type {number} */ a, /** @type {number} */ b) =>
        joinHtml(
          v.parts
            .slice(a, b)
            .map(p =>
              pmRows(
                p,
                html`${p.part_name || p.part_number}${p.color_name ? html` <span class="text-mut text-1">(${colorName(p.color_name)})</span>` : ''}`,
                st.ctx,
              ),
            ),
        ),
    },
    figs: {
      count: v.figs.length,
      rowsOf: (/** @type {number} */ i) => purchases(/** @type {{ acquisitions?: unknown[] }} */ (v.figs[i])),
      render: (/** @type {number} */ a, /** @type {number} */ b) =>
        joinHtml(v.figs.slice(a, b).map(f => pmRows(f, html`${f.fig_name || f.fig_number}`, st.ctx))),
    },
  };
}

/** Search in the page (Ctrl+F) only sees drawn rows: one button draws them all. */
function showAllButton(/** @type {number} */ n) {
  return html`<div class="fin-more-rows" id="fin-more-rows"><button type="button" class="btn bs btn-sm" data-click="finShowAll">${tRaw('finance.show_all', { n })}</button></div>`;
}

/** Tables from the current state: search and sort; each table draws its rows through a window. */
function renderFinanceTables() {
  const st = financesState.loaded;
  if (!st) return;
  const v = financeView(st);
  const total = v.sets.length + v.parts.length + v.figs.length;
  const windowed = !financesState.all && [v.sets, v.parts, v.figs].some(l => l.length >= WINDOW_FROM);
  const noHits =
    financesState.search && !v.sets.length && !v.parts.length && !v.figs.length
      ? html`<p class="text-mut">${tRaw('common.no_hits', { query: financesState.search })}</p>`
      : '';
  setHtml(
    G('fin-tbl'),
    html`${noHits}${setsTable(st.purchase, st.value, st.cur, withoutPurchase(st.sets))}${manualSection({
      kind: 'parts',
      title: tRaw('parts.manual_section'),
      symbol: 'part',
      count: v.parts.length,
      purchase: st.purchase.parts,
      value: st.value.parts,
      cur: st.cur,
      withoutPrice: withoutPurchase(st.parts),
    })}${manualSection({
      kind: 'figs',
      title: tRaw('finance.figs_section'),
      symbol: 'minifig',
      count: v.figs.length,
      purchase: st.purchase.figs,
      value: st.value.figs,
      cur: st.cur,
      withoutPrice: withoutPurchase(st.figs),
    })}${windowed ? showAllButton(total) : ''}${totalsTable(st.purchase, st.value, st.cur, st.basis, [v.sets.length, v.parts.length, v.figs.length].filter(n => n > 0).length > 1)}`,
  );
  const k = kinds(st, v);
  financesState.windows = [];
  for (const kind of /** @type {const} */ (['sets', 'parts', 'figs'])) {
    const body = /** @type {HTMLElement | null} */ (queryOne(`#fin-tbl [data-fin-kind="${kind}"] tbody`));
    if (!body) continue;
    const w = windowRows({ container: body, estimate: 57, ...k[kind] });
    if (financesState.all) w.showAll();
    financesState.windows.push(w);
  }
  if (financesState.search) reportHits(tRaw('match.entries', { n: total }));
  // The filter survives the redraw; otherwise the chips would show a selection the table no longer has.
  finFilterApply();
}

function finShowAll() {
  financesState.all = true;
  for (const w of financesState.windows) w.showAll();
  G('fin-more-rows')?.remove();
}

/** @this {HTMLInputElement} */
function finSearch() {
  const value = this.value.trim();
  clearTimeout(financesState.searchTimer);
  financesState.searchTimer = setTimeout(() => {
    financesState.search = value;
    financesState.all = false;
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
 * "all" clears; deselecting the last kind also means all, since an empty view is no filter.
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
  finShowAll,
  finSearch,
  finSort,
  finFilter,
});

// Opening the view loads the part first (view-hooks.js); an emit before that finds no open finances to reload.
registerView('finance', { open: () => loadFinance() });
subscribe('financesLoad', () => loadFinance());
