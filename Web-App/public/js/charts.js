// Price history, value development and market price rows as SVG/HTML. Pure rendering without fetches; set detail,
// wishlist, part detail and finances draw the same axes and the same crosshair with it.
import { accountCurrency } from './state.js';
import { G, setHtml } from './dom.js';
import { fmtDate, fmtN } from './format.js';
import { detailRow, pnlBadge } from './components.js';
import { t, tRaw } from '../i18n.js';
import { html, rawHtml, joinHtml } from './escaping.js';
import { crosshairParts } from './crosshair.js';
import { timeSplit } from './time-axis.js';
import {
  axesSituation,
  fontFactor,
  inImage,
  moment,
  niceSplit,
  referenceLegend,
  referenceLine,
  xLabel,
  yAmountsInner,
  yAxis,
} from './chart-axes.js';
import { viewState } from './view-state.js';

/** Response of /v2/…/price-history, as far as the charts read it.
 * @typedef {Partial<Pick<import('../../frontend-types/contract').PriceHistoryResponse, 'chart' | 'history_new' | 'history_used' | 'by_condition'>> | null | undefined} PriceData */

/**
 * Market price and development per condition. The server only delivers conditions with an acquisition; reloaded after every save,
 * a new row thus appears by itself.
 * @param {{ by_condition?: import('../../frontend-types/contract').PriceByCondition }} ph
 */
export function renderMarketRows(ph, targetId = 'm-market-rows') {
  const el = G(targetId);
  if (!el) return;
  const LABEL = { N: t('common.condition_new'), U: t('common.condition_used') };
  /** @type {('N' | 'U')[]} */
  const STATES = ['N', 'U'];
  // In the set dialog value and profit are at the top as a header: they are what one looks for there.
  if (el.dataset.header) {
    const parts = STATES.flatMap(c => {
      const d = ph?.by_condition?.[c];
      return d ? [{ c, d }] : [];
    }).map(({ c, d }) => {
      const value = d.market_price != null ? fmtN(d.market_price, accountCurrency) : tRaw('detail.no_market_price');
      const pnl = pnlBadge(d.pnl_percent, d.purchase_price);
      const basis =
        pnl && d.pnl_percent != null && !/pnl-gift/.test(String(pnl))
          ? html` <span class="wk-basis">${tRaw('detail.to_purchase_price')}</span>`
          : '';
      return html`${html`<div class="wk-row"><span class="wk-label">${t('detail.market_price')} · ${LABEL[c]}</span>`}${html`<span class="wk-value${d.market_price != null ? ' price' : ''}">${value}</span>${pnl ? html`<span class="wk-guv">${pnl}${basis}</span>` : ''}</div>`}`;
    });
    setHtml(
      el,
      parts.length
        ? joinHtml(parts)
        : html`<div class="wk-row"><span class="wk-label">${t('detail.market_price')}</span><span class="wk-value text-mut">${tRaw('detail.no_market_price')}</span></div>`,
    );
    return;
  }
  const rows = STATES.flatMap(c => {
    const d = ph?.by_condition?.[c];
    return d ? [{ c, d }] : [];
  }).map(({ c, d }) => {
    const price =
      d.market_price != null
        ? html`<span class="price price-strong">${fmtN(d.market_price, accountCurrency)}</span>`
        : html`<span data-style="color:var(--mut)">—</span>`;
    const pnl = pnlBadge(d.pnl_percent, d.purchase_price);
    return detailRow(html`${tRaw('detail.market_price')} (${LABEL[c]})`, html`${price}${pnl}`, {
      valueStyle: 'display:flex;align-items:center;gap:8px',
    });
  });
  setHtml(el, joinHtml(rows));
}

/**
 * The series of the price history per condition, from the server's chart data (src/finances/chartData.ts). Before
 * firstRealIndex there are padded zeros; the purchase price on the purchase day is not a market price and stands as a point
 * there.
 * @param {PriceData} data @returns {{ key: string, name: string, color: string, pts: { x: string, y: number }[], purchase: number, purchaseTag: string | null }[]}
 */
function priceRows(data) {
  /** @type {Record<string, string>} */
  const NAMES = { N: tRaw('common.condition_new'), U: tRaw('common.condition_used') };
  // Colors from the theme; var() also works in inline SVG in stroke and stop-color.
  /** @type {Record<string, string>} */
  const COLORS = { N: 'var(--chart-new)', U: 'var(--chart-used)' };
  const purchaseDays = (/** @type {string} */ k) =>
    new Set(
      ((k === 'U' ? data?.history_used : data?.history_new) || [])
        .filter(p => p?.is_purchase_price)
        .map(p => String(p.recorded_at)),
    );
  return (data?.chart?.values || [])
    .map(sd => {
      const days = purchaseDays(sd.name);
      return {
        key: sd.name,
        name: NAMES[sd.name] || sd.name,
        color: COLORS[sd.name] || 'var(--mut)',
        pts: (sd.values || []).slice(sd.firstRealIndex ?? 0).filter(pt => pt.y > 0 && !days.has(String(pt.x))),
        purchase: Number(sd.name === 'N' || sd.name === 'U' ? data?.by_condition?.[sd.name]?.purchase_price : 0) || 0,
        purchaseTag: [...days][0] || null,
      };
    })
    .filter(sd => sd.pts.length > 0);
}

/**
 * A series as a line with a gradient area; a single point as a circle.
 * `gid` is unique per chart, otherwise a second SVG would take the first gradient.
 * @param {{ color: string, pts: { x: string, y: number }[] }} sd @param {string} gid
 * @param {(d: string) => number} xOf @param {(v: number) => number} yOf @param {number} bottom @param {number} f
 */
function priceLine(sd, gid, xOf, yOf, bottom, f) {
  const pts = sd.pts.map(p => `${xOf(p.x).toFixed(1)},${yOf(p.y).toFixed(1)}`);
  if (pts.length < 2) {
    const [cx, cy] = pts[0].split(',');
    return html`<circle cx="${cx}" cy="${cy}" r="${3.5 * f}" fill="${sd.color}"/>`;
  }
  const area = `${xOf(sd.pts[0].x).toFixed(1)},${bottom} ${pts.join(' ')} ${xOf(sd.pts[sd.pts.length - 1].x).toFixed(1)},${bottom}`;
  return html`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${sd.color}" stop-opacity=".16"/>
        <stop offset="100%" stop-color="${sd.color}" stop-opacity="0"/>
      </linearGradient></defs>
      <polygon points="${area}" fill="url(#${gid})"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="${sd.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
}

const chartsState = viewState(() => ({
  /** Identifiers of the gradients in the SVG; a counter is enough, they only need to be unique on the page. */
  nextId: 0,
}));

/**
 * Price history with two lines (new and used) on a common scale. The x position comes from the date,
 * not from the index: used prices often start later, and stretched series would show a comparison that
 * does not exist.
 * @param {PriceData} data
 *   Response of /v2/sets/:number/price-history
 * @param {string} [uid]  abbreviation for the gradient IDs in the SVG
 * @param {number} [width]
 * @param {Set<string>} [medium] conditions whose purchase price is the average of several purchases ("Ø purchase price")
 * @returns {import('./escaping.js').SafeHtml} SVG markup or a hint text
 */
export function priceChartSVG(data, uid = `p${++chartsState.nextId}`, width = 700, medium = new Set()) {
  const axis = data?.chart?.x || [];
  const series = priceRows(data);

  if (!series.length || axis.length < 2) {
    return html`<span data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('detail.no_history')}</span>`;
  }

  const toTime = moment;
  // The axis starts at the first market price; an earlier purchase stands as a point at the left edge.
  const firstPoint = series.flatMap(sd => sd.pts.map(p => p.x)).sort((a, b) => toTime(a) - toTime(b))[0];
  const first = toTime(firstPoint) < toTime(axis[axis.length - 1]) ? firstPoint : axis[0],
    last = axis[axis.length - 1];
  const span = Math.max(1, toTime(last) - toTime(first));

  const purchases = series.filter(sd => sd.purchase > 0);
  const vals = [...series.flatMap(sd => sd.pts.map(p => p.y)), ...purchases.map(sd => sd.purchase)];
  const division = niceSplit(Math.min(...vals), Math.max(...vals), 4);
  const min = Math.max(0, division.of),
    max = division.bis,
    range = max - min || 1;
  const f = fontFactor(),
    fs = 12 * f;
  const W = width;
  const situation = axesSituation(division, accountCurrency, fs, W, 14 * f);
  const PAD = {
    l: situation.links,
    r: situation.inside ? 6 * f : 14 * f,
    t: situation.inside ? 22 * f : 12 * f,
    b: 46 * f,
  };
  const purchaseText = (/** @type {{ key: string, name: string, purchase: number }} */ sd) =>
    `${tRaw(medium.has(sd.key) ? 'detail.purchase_price_avg' : 'detail.purchase_price')}${series.length > 1 ? ' ' + sd.name : ''} ${fmtN(sd.purchase, accountCurrency)}`;
  const refLegend = referenceLegend(
    purchases
      .filter(sd => !inImage(purchaseText(sd), PAD.l, W - PAD.r, f))
      .map(sd => ({ text: purchaseText(sd), color: sd.color })),
    W,
    f,
  );
  const hCurve = Math.round(200 * (1 + (f - 1) * 0.6)),
    H = hCurve + refLegend.height;
  PAD.b += refLegend.height;
  const iw = W - PAD.l - PAD.r,
    ih = H - PAD.t - PAD.b,
    bottom = PAD.t + ih;
  const yOf = (/** @type {number} */ v) => PAD.t + ih - ((v - min) / range) * ih;
  const xOf = (/** @type {string} */ d) => PAD.l + ((toTime(d) - toTime(first)) / span) * iw;

  const parts = series.map((sd, i) => priceLine(sd, `pg-${uid}-${i}`, xOf, yOf, bottom, f));

  const purchaseLines = purchases.map(sd =>
    referenceLine(
      sd.purchase,
      yOf,
      PAD.l,
      W - PAD.r,
      inImage(purchaseText(sd), PAD.l, W - PAD.r, f) ? purchaseText(sd) : '',
      sd.color,
      yOf(sd.pts[sd.pts.length - 1].y),
      f,
      hCurve,
    ),
  );

  const purchasePoints = purchases
    .flatMap(sd => (sd.purchaseTag ? [{ ...sd, purchaseTag: sd.purchaseTag }] : []))
    .map(
      sd =>
        html`<circle cx="${Math.max(PAD.l, xOf(sd.purchaseTag)).toFixed(1)}" cy="${yOf(sd.purchase).toFixed(1)}" r="${4.5 * f}" fill="var(--sur)" stroke="${sd.color}" stroke-width="2" class="purchase-dot"><title>${tRaw('detail.purchase_price')} ${fmtN(sd.purchase, accountCurrency)}</title></circle>`,
    );

  const fmtDay = (/** @type {string} */ d) => fmtDate(new Date(toTime(d)));
  const xTicks = xLabel(
    timeSplit(toTime(first), toTime(last), Math.floor(iw / (80 * f))).map(s => ({
      x: PAD.l + ((s.t - toTime(first)) / span) * iw,
      text: s.text,
    })),
    hCurve - 26 * f,
    W - PAD.r,
    f,
    fs,
  );
  const legend = series.map(
    (sd, i) =>
      // From the left edge instead of from the axis: with a large font the axis margin is so wide that "Neuware" would otherwise break off on the right.
      html`<g transform="translate(${4 + i * Math.min(120 * f, (W - 8) / series.length)}, ${hCurve - 6 * f})">
       <line x1="0" y1="${-4 * f}" x2="${16 * f}" y2="${-4 * f}" stroke="${sd.color}" stroke-width="2.5" stroke-linecap="round"/>
       <text x="${22 * f}" y="0" font-size="${fs}" fill="var(--txt)" font-family="inherit">${sd.name}</text>
     </g>`,
  );

  // Crosshair: per day of the axis the values of all series that have a point there.
  const days = [...new Set(series.flatMap(sd => sd.pts.map(p => p.x)))].sort((a, b) => toTime(a) - toTime(b));
  const dots = days.map(tag => {
    const values = series.map(sd => sd.pts.find(p => p.x === tag)?.y ?? null);
    return {
      x: +xOf(tag).toFixed(1),
      y: values.map(v => (v == null ? null : +yOf(v).toFixed(1))),
      t: [
        fmtDay(tag),
        ...series
          .map((sd, k) =>
            values[k] == null ? null : (series.length > 1 ? sd.name + ' ' : '') + fmtN(values[k], accountCurrency),
          )
          .filter(z => z !== null),
      ],
    };
  });
  const fk = crosshairParts(
    dots,
    series.map(sd => sd.color),
    PAD.t,
    bottom,
    f,
  );

  const summary = [
    tRaw('detail.chart.summary', {
      title: tRaw('detail.price_history'),
      of: fmtDay(first),
      bis: fmtDay(last),
      rows: series
        .map(sd =>
          tRaw('detail.chart.series', { name: sd.name, value: fmtN(sd.pts[sd.pts.length - 1].y, accountCurrency) }),
        )
        .join('; '),
    }),
    min > 0 ? tRaw('chart.axis_from', { value: fmtN(min, accountCurrency) }) : '',
    tRaw('chart.keys'),
  ]
    .filter(Boolean)
    .join('. ');
  return html`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" class="chart chart-price" role="img" aria-label="${summary}" data-surface="${iw.toFixed(0)}"${rawHtml(fk.attr)}>
    ${yAxis(division, min, yOf, PAD.l, W - PAD.r, PAD.t, bottom, accountCurrency, f, situation.inside)}
    ${parts}
    ${purchaseLines}
    ${purchasePoints}
    ${
      situation.inside
        ? yAmountsInner(
            division,
            min,
            yOf,
            PAD.l,
            accountCurrency,
            f,
            purchases.map(sd => yOf(sd.purchase)),
          )
        : ''
    }
    ${xTicks}
    ${legend}${refLegend.svg(hCurve)}
    ${fk.svg}
  </svg>`;
}
