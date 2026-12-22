import { loadDisplay, clearerReason, pnlBadge } from './components.js';
import { registerActions } from '../core/registry.js';
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { ico, byId, setHtml } from '../generic/dom.js';
import { fmtDate, fmtN } from '../generic/format.js';
import { scopeMode } from './account-filter.js';
import { chartWidth } from '../generic/chart-axes.js';
import { portfolioChartSVG, chartEmpty } from './portfolio-chart.js';
import { viewState } from '../core/view-state.js';
import { stored } from '../core/storage.js';
import { isGuest } from '../core/share-mode.js';
import { subscribe } from '../core/events.js';

/** @typedef {import('./finance-metrics.js').Overview} Overview */
// The chosen period is a preference of the device, like the parts order: kept per browser, so the
// overview opens with it instead of asking again each time. Without a choice yet: a month.
const PERIOD_KEY = 'bim_finance_period';
const PERIODS = ['week', 'month', 'year', 'max'];
const storedPeriod = stored.get(PERIOD_KEY);
const valueCurveState = viewState(() => ({
  // Value trend of the holdings: period, curve and reference line all from /v2/finance/overview.
  chartPeriod: storedPeriod && PERIODS.includes(storedPeriod) ? storedPeriod : 'month',
  /** Last drawn snapshot — redrawn in the new width when the phone is rotated. @type {Overview | null} */
  last: null,
  curveWidth: 0,
  /** The cards of the finances tab show every snapshot this file fetches (finances.js registers them):
   * cards and curve always come from one calculation. @type {(o: Overview) => void} */
  showCards: () => {},
}));
/**
 * @param {string} period
 */
function setChartPeriod(period) {
  valueCurveState.chartPeriod = period;
  stored.set(PERIOD_KEY, period);
  markPeriod();
  loadPortfolioChart();
}

/** Only the period buttons: the filter chips below share the same class. */
function markPeriod() {
  document.querySelectorAll('.period-choice .period-btn').forEach(b => {
    const on = /** @type {HTMLElement} */ (b).dataset.period === valueCurveState.chartPeriod;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
// The period buttons come with the finances page, which mounts after this module loads.
subscribe('templateMounted', id => {
  if (id === 'tab-finance') markPeriod();
});

/** Period and account filter of the snapshot on show, as the query of /v2/finance/overview. */
export const overviewQuery = () =>
  `period=${valueCurveState.chartPeriod}${scopeMode('finance') !== 'all' ? '&accounts=' + scopeMode('finance') : ''}`;

/** Is a curve already showing? Then it stays put if the metrics fail to load. */
export const hasCurve = () => !!valueCurveState.last?.chart.enough_history;

/** Hidden (width 0) it stays as it is: drawn at the fallback width the font came back half size. */
function redrawCurve() {
  const el = byId('portfolio-chart');
  if (!valueCurveState.last?.chart.enough_history || !el?.querySelector('svg') || !el.clientWidth) return;
  const b = chartWidth(el);
  if (Math.abs(b - valueCurveState.curveWidth) < 24) return;
  valueCurveState.curveWidth = b;
  setHtml(el, portfolioChartSVG(valueCurveState.last.chart, b, valueCurveState.last.currency));
}
window.addEventListener('resize', redrawCurve);
{
  const el = byId('portfolio-chart');
  // Only on the next frame: redrawing changes the height of the observed element, and in the same pass
  // Chrome reported a "ResizeObserver loop …" for it.
  if (el && typeof ResizeObserver === 'function')
    new ResizeObserver(() => requestAnimationFrame(redrawCurve)).observe(el);
}

/** A notice like a list's error state, when the snapshot could not be fetched.
 * @param {boolean} offline @param {{ networkError?: boolean, status?: number, error?: unknown } | null | undefined} d */
function chartUnavailable(offline, d) {
  const { reason, details } = offline ? { reason: tText('api.unreachable') } : clearerReason(d);
  return html`${html`<div class="empty empty-state small error-state" role="status"><div class="empty-ico">${ico('warning')}</div>`}${html`<h2>${tText('chart.unavailable')}</h2><p>${reason}</p>`}${details ? html`<details class="error-details"><summary>${tText('list.details')}</summary><code>${details}</code></details>` : ''}${html`<button type="button" class="btn btn-secondary" data-reading data-click="loadPortfolioChart">${ico('refresh')}<span>${tText('list.again')}</span></button></div>`}`;
}

/** @param {boolean} disabled */
function setPeriodButtons(disabled) {
  /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.period-choice .period-btn')).forEach(b => {
    b.disabled = disabled;
  });
}

/** The change over the period, against the curve's first point ("since 4 Sept"). @param {Overview} o */
function showPeriodChange(o) {
  const el = byId('portfolio-pnl');
  if (!el) return;
  const c = o.chart.change;
  if (!c || !o.chart.enough_history) {
    el.replaceChildren();
    return;
  }
  setHtml(
    el,
    // Label first: the percentage is the market value's change, not the profit next to the hero figure.
    html`<span class="pnl-period">${tText('finance.change.since', { date: fmtDate(c.since) })}</span> ${pnlBadge(c.percent)}`,
  );
}

/** Header value, curve and change of one snapshot. @param {Overview} o */
export function showChart(o) {
  const el = byId('portfolio-chart');
  if (!el) return;
  valueCurveState.last = o;
  byId('portfolio-current').textContent = o.cards.market_value > 0 ? fmtN(o.cards.market_value, o.currency) : '—';
  // The curve covers the comparable positions; when that is not all of them, its header says so
  // instead of showing a second "Marktwert" next to the headline card.
  byId('portfolio-current-label').textContent = o.cards.value_partial
    ? tText('finance.comparable', { n: o.positions.valued, of: o.positions.total })
    : tText('finance.market_label');
  // With no history at all ("Max" empty) there is no period to choose from.
  const noHistory = !o.chart.enough_history && valueCurveState.chartPeriod === 'max';
  setPeriodButtons(noHistory);
  // Without any history the periods offer nothing to pick; disabled chips only looked broken.
  const choice = /** @type {HTMLElement | null} */ (document.querySelector('.period-choice'));
  if (choice) choice.hidden = noHistory;
  showPeriodChange(o);
  if (!o.chart.enough_history) {
    setHtml(el, chartEmpty());
    return;
  }
  valueCurveState.curveWidth = chartWidth(el);
  setHtml(el, portfolioChartSVG(o.chart, valueCurveState.curveWidth, o.currency));
}

/** A failed snapshot: the reason in the chart box, the period buttons off.
 * @param {{ networkError?: boolean, status?: number, error?: unknown } | null | undefined} d */
export function showChartFailure(d) {
  valueCurveState.last = null;
  setPeriodButtons(true);
  setHtml(byId('portfolio-chart'), chartUnavailable(!!d?.networkError, d));
}

/** @param {(o: Overview) => void} show */
export function onSnapshot(show) {
  valueCurveState.showCards = show;
}

/** A new period: only the chart, from the basis of the snapshot whose cards are showing, so cards and curve
 * keep showing one calculation. Without a snapshot yet (or as a guest, whose share has no such route) the
 * whole overview. */
async function loadPortfolioChart() {
  const el = byId('portfolio-chart');
  if (!el) return;
  setHtml(el, loadDisplay(tText('common.loading'), { small: true }));
  const last = valueCurveState.last;
  if (last && !isGuest()) {
    const d = await api('GET', `/v2/finance/curve?${overviewQuery()}`);
    if (!d.success) {
      if (d.status === 401) return;
      showChartFailure(d);
      return;
    }
    showChart({ ...last, chart: d.chart });
    return;
  }
  const d = await api('GET', `/v2/finance/overview?${overviewQuery()}`);
  if (!d.success) {
    if (d.status === 401) return;
    showChartFailure(d);
    return;
  }
  valueCurveState.showCards(d);
  showChart(d);
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
registerActions({
  loadPortfolioChart,
  setChartPeriod,
});
