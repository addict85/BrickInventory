/** The guest's finances: market values and their history always; cost basis, gain, purchase prices and
 * purchase dates only where the owner shows purchase prices. Same shapes as the owner's finance routes,
 * every field named, so the web page draws them with the owner's own tables and cards. */
import { pageFrom, type PageRequest } from '../../infra/page';
import type { Query } from '../../contract';
import type { SharesContext } from '../context';
import type { Guest } from '../guest';
import { amount, ifPrices, image, isoTime } from './viewsValues';

type Finances = SharesContext['finances'];
/** The finances' own row types: a field renamed there fails the build here instead of reading as null for a guest. */
type ValuedRow =
  | Awaited<ReturnType<Finances['valueSets']>>['sets'][number]
  | Awaited<ReturnType<Finances['valueParts']>>['parts'][number]
  | Awaited<ReturnType<Finances['valueMinifigs']>>['figs'][number];
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** Market figures always; the purchase rows and every purchase figure only with purchase prices. */
function valued(r: ValuedRow, g: Guest) {
  return {
    quantity: r.quantity,
    condition: text(r.condition),
    conditions: r.conditions,
    image_url: text(r.image_url),
    image_local: text(r.image_local),
    avg_price: amount(r.avg_price ?? r.qty_avg_price),
    value_total: amount(r.value_total),
    purchase_price: ifPrices(g, amount(r.purchase_price)),
    purchase_total: ifPrices(g, amount(r.purchase_total)),
    pnl_percent: ifPrices(g, amount(r.pnl_percent)),
    acquisitions: g.showPurchasePrices
      ? r.acquisitions.map(a => ({
          condition: a.condition,
          quantity: a.quantity,
          created_at: isoTime(a.created_at),
          purchase_price: amount(a.purchase_price),
          purchase_total: amount(a.purchase_total),
          avg_price: amount(a.avg_price),
          value_total: amount(a.value_total),
          pnl_percent: amount(a.pnl_percent),
          price_estimated: a.price_estimated === true,
        }))
      : [],
  };
}

type Valuation = Query<'GET /api/v2/share/finances/sets'>;
/** Search and sort as the owner's table does them; without either, every row in the owner's order. */
function listed<T extends { name: string; purchase: number; value: number; pnl: number }>(
  rows: T[],
  q: Valuation,
  g: Guest,
) {
  const s = q.search?.trim().toLocaleLowerCase();
  const hits = s ? rows.filter(r => r.name.toLocaleLowerCase().includes(s)) : rows;
  const sort = q.sort === 'purchase' || q.sort === 'pnl' ? (g.showPurchasePrices ? q.sort : undefined) : q.sort;
  if (sort === 'name') hits.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort) hits.sort((a, b) => (b[sort] > a[sort] ? 1 : b[sort] < a[sort] ? -1 : 0));
  return pageFrom(hits, q as PageRequest);
}
const sortable = <T extends { purchase_total: number | null; value_total: number | null; pnl_percent: number | null }>(
  name: string,
  r: T,
) => ({ name, purchase: r.purchase_total ?? 0, value: r.value_total ?? 0, pnl: r.pnl_percent ?? -Infinity, row: r });

export async function guestValuationSets(k: SharesContext, g: Guest, q: Valuation) {
  const data = await k.finances.valueSets(g.owner, [g.owner]);
  const rows = data.sets.map(s => {
    const row = {
      ...valued(s, g),
      set_number: String(s.set_number),
      name: text(s.name),
      year: s.year == null ? null : Number(s.year),
      added_at: isoTime(s.added_at),
      min_price: amount(s.min_price),
      max_price: amount(s.max_price),
      qty_avg_price: amount(s.qty_avg_price),
      no_price: s.no_price === true,
      bl_unknown: s.bl_unknown === true,
      price_pending: s.price_pending === true,
      error: text(s.error),
      error_code: text(s.error_code),
    };
    return sortable(`${row.name ?? ''} ${row.set_number}`, row);
  });
  const { entries, ...page } = listed(rows, q, g);
  return {
    ...page,
    currency: data.currency,
    value_total: Number(data.totals.qty_avg),
    sets: entries.map(e => e.row),
  };
}

export async function guestValuationParts(k: SharesContext, g: Guest, q: Valuation) {
  const data = await k.finances.valueParts(g.owner, [g.owner]);
  const rows = data.parts.map(p => {
    const row = {
      ...valued(p, g),
      part_number: String(p.part_number),
      bl_part_number: text(p.bl_part_number),
      part_name: text(p.part_name),
      color_id: Number(p.color_id ?? 0),
      color_name: text(p.color_name),
      color_hex: text(p.color_hex),
    };
    return sortable(`${row.part_name ?? ''} ${row.part_number} ${row.color_name ?? ''}`, row);
  });
  const { entries, ...page } = listed(rows, q, g);
  return { ...page, currency: data.currency, value_total: Number(data.value_total), parts: entries.map(e => e.row) };
}

export async function guestValuationMinifigs(k: SharesContext, g: Guest, q: Valuation) {
  const data = await k.finances.valueMinifigs(g.owner, [g.owner]);
  const rows = data.figs.map(f => {
    const row = {
      ...valued(f, g),
      fig_number: String(f.fig_number),
      bl_fig_number: text(f.bl_fig_number),
      fig_name: text(f.fig_name),
      estimated_from_parts: typeof f.estimated_from_parts === 'boolean' ? f.estimated_from_parts : null,
      coverage: amount(f.coverage),
    };
    return sortable(`${row.fig_name ?? ''} ${row.fig_number}`, row);
  });
  const { entries, ...page } = listed(rows, q, g);
  return { ...page, currency: data.currency, value_total: Number(data.value_total), figs: entries.map(e => e.row) };
}

/** The owner's overview for one period; what only purchase prices make is null or zero without them. */
export async function guestOverview(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/finances/overview'>) {
  const o = await k.finances.financeOverview(g.owner, [g.owner], q.period ?? 'max');
  const p = g.showPurchasePrices;
  const c = o.cards;
  const section = (s: { purchase: number; value: number }) => ({ purchase: p ? s.purchase : null, value: s.value });
  return {
    as_of: o.as_of,
    currency: o.currency,
    price_service: o.price_service,
    older_price_service: o.older_price_service,
    prices_oldest_at: o.prices_oldest_at,
    cards: {
      cost_basis: p ? c.cost_basis : null,
      market_value: c.market_value,
      pnl_amount: p ? c.pnl_amount : null,
      pnl_percent: p ? c.pnl_percent : null,
      total_paid: p ? c.total_paid : null,
      total_market_value: c.total_market_value,
      cost_partial: p ? c.cost_partial : false,
      value_partial: c.value_partial,
    },
    positions: {
      total: o.positions.total,
      valued: o.positions.valued,
      without_market_price: o.positions.without_market_price,
      without_purchase_price: p ? o.positions.without_purchase_price : 0,
      estimated_purchase_prices: p ? o.positions.estimated_purchase_prices : 0,
      foreign_currency_purchases: p ? o.positions.foreign_currency_purchases : 0,
    },
    excluded: {
      without_market_price_cost: p ? o.excluded.without_market_price_cost : null,
      without_purchase_price_value: p ? o.excluded.without_purchase_price_value : 0,
    },
    sections: { sets: section(o.sections.sets), parts: section(o.sections.parts), figs: section(o.sections.figs) },
    price_range: o.price_range,
    day_change: o.day_change,
    chart: { ...o.chart, reference_line: p ? o.chart.reference_line : null },
  };
}

/** The released app's single finances page: market values and their history always; cost basis, gain and
 * purchase prices only if the owner allowed them. */
export async function guestFinances(k: SharesContext, g: Guest, q: PageRequest) {
  const prices = g.showPurchasePrices;
  const overview = await k.finances.financeOverview(g.owner, [g.owner], 'max');
  const valuation = await k.finances.valueSets(g.owner, [g.owner]);
  const { entries, ...page } = pageFrom(valuation.sets, q);
  const c = overview.cards;
  return {
    currency: overview.currency,
    as_of: overview.as_of,
    market_value: c.market_value,
    cost_basis: prices ? c.cost_basis : null,
    pnl_amount: prices ? c.pnl_amount : null,
    pnl_percent: prices ? c.pnl_percent : null,
    history: overview.chart.points.map(pt => ({ date: pt.date, value: pt.value })),
    chart: { ...overview.chart, reference_line: prices ? overview.chart.reference_line : null },
    ...page,
    sets: entries.map(s => ({
      set_number: s.set_number,
      name: s.name,
      year: s.year,
      quantity: s.quantity,
      condition: s.condition,
      market_price: amount(s.qty_avg_price),
      value_total: amount(s.value_total),
      purchase_price: prices ? amount(s.purchase_price) : null,
      purchase_total: prices ? amount(s.purchase_total) : null,
      image: image(s),
    })),
  };
}
