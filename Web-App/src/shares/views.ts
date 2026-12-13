/** What a guest sees per view: own projections over the owner's data, read under the share proof
 * (migration 0156), so the database itself refuses every write. Fields are named one by one: no
 * storage location, note, source, account or household data; purchase prices only where allowed. */
import { pageFrom, type PagesWish } from '../infra/page';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import { periodFrom } from '../finances';
import type { SharesContext } from './context';
import type { Guest } from './guest';

type Search = PagesWish & { search?: string | undefined };

const image = (r: { image_local?: string | null; image_url?: string | null }) => r.image_local || r.image_url || null;
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const ownerCurrency = (k: SharesContext, g: Guest) =>
  k.settings.userValue(g.owner, 'currency', DEFAULT_CURRENCY).then(String);

export async function guestSets(k: SharesContext, g: Guest, q: Search) {
  const r = await k.sets.readSets([g.owner], { search: q.search, page: q.page, page_size: q.page_size });
  return {
    total: r.total,
    sets: r.sets.map(s => ({
      set_number: s.set_number,
      name: s.name,
      year: s.year,
      theme: s.theme,
      pieces: s.pieces,
      minifigs: s.minifigs,
      quantity: s.quantity,
      condition: s.condition,
      image: image(s),
    })),
  };
}

export async function guestParts(k: SharesContext, g: Guest, q: Search) {
  const r = await k.parts.readParts([g.owner], { search: q.search, page: q.page, page_size: q.page_size });
  return {
    total: r.total,
    page: r.page_size ? (q.page ?? 1) : 1,
    page_size: r.page_size,
    parts: r.parts.map(p => ({
      part_number: p.part_number,
      part_name: p.part_name,
      color_id: p.color_id,
      color_name: p.color_name,
      color_hex: p.color_hex,
      quantity: p.total_quantity,
      image: p.image_url ?? null,
    })),
  };
}

export async function guestMinifigs(k: SharesContext, g: Guest, q: Search) {
  const r = await k.minifigs.readMinifigs([g.owner], { search: q.search, page: q.page, page_size: q.page_size });
  return {
    total: r.total,
    figs: r.figs.map(f => ({
      fig_number: f.fig_number,
      fig_name: f.fig_name,
      quantity: f.total_quantity ?? f.quantity,
      condition: f.condition,
      image: image(f),
    })),
  };
}

export async function guestWanted(k: SharesContext, g: Guest, q: Search) {
  const currency = await ownerCurrency(k, g);
  const items = await k.wanted.wantedItemsOf([g.owner], undefined, currency, { search: q.search });
  const { entries, ...page } = pageFrom(items, q);
  return {
    ...page,
    currency,
    items: entries.map(w => ({
      set_number: w.set_number,
      name: w.name,
      year: w.year,
      pieces: w.num_parts,
      condition: w.condition,
      market_price: amount(w.market_price),
      image: image(w),
    })),
  };
}

/** Market values and their history always; cost basis, gain and purchase prices only if the owner allowed them. */
export async function guestFinances(k: SharesContext, g: Guest, q: PagesWish) {
  const prices = g.showPurchasePrices;
  const overview = await k.finances.financeOverview(g.owner, [g.owner], periodFrom('max'));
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
    history: overview.chart.points.map(p => ({ date: p.date, value: p.value })),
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
