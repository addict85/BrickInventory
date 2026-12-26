// A share's parts and minifigures as its guest sees them: lists, one piece, counts and manual entries.
import { pageFrom } from '../../infra/page';
import type { Query } from '../../contract';
import { notFound } from '../../infra/errorTexts';
import type { SharesContext } from '../context';
import type { Guest } from '../guest';
import { amount, ifPrices, image, isoTime, text } from './viewsValues';

type PartRow = Awaited<ReturnType<SharesContext['parts']['readParts']>>['parts'][number];

function guestPartRow(p: PartRow) {
  const r = p as PartRow & Record<string, unknown>;
  return {
    part_number: p.part_number,
    part_name: p.part_name,
    color_id: p.color_id,
    color_name: p.color_name,
    color_hex: p.color_hex,
    quantity: p.total_quantity,
    image: p.image_url ?? null,
    bl_part_number: text(r.bl_part_number),
    total_quantity: p.total_quantity,
    is_spare: r.is_spare === true,
    condition: text(r.condition),
    category_name: text(r.category_name),
    image_url: p.image_url ?? null,
    image_local: text(r.image_local),
    in_sets: text(r.in_sets),
    ...('category_label' in r ? { category_label: text(r.category_label) } : {}),
  };
}

/** A part or figure as the list shows it, and the owner's sets that hold it; no storage, no owner ids.
 * The header comes from the list read because a loose part belongs to no set. */
export async function guestPart(k: SharesContext, g: Guest, partNumber: string, colorId: number) {
  const list = await guestParts(k, g, { search: partNumber, page: 1, page_size: 60 });
  const p = list.parts.find(x => x.part_number === partNumber && x.color_id === colorId);
  if (!p) notFound();
  const { item, sets } = await k.inventory.usingSets([g.owner], 'parts', {
    part_number: partNumber,
    color_id: colorId,
  });
  return {
    item: {
      number: p.part_number,
      name: p.part_name,
      color_id: p.color_id,
      color_name: p.color_name,
      color_hex: p.color_hex,
      category_name: item?.category_name ?? p.category_name,
      quantity: p.quantity,
      image: p.image,
      total_quantity: p.total_quantity,
      is_spare: item?.is_spare ?? p.is_spare,
      image_url: p.image_url,
      image_local: p.image_local ?? item?.image_local ?? null,
    },
    sets: setsOf(sets),
  };
}

export async function guestMinifig(k: SharesContext, g: Guest, figNumber: string) {
  const list = await guestMinifigs(k, g, { search: figNumber, page: 1, page_size: 60 });
  const f = list.figs.find(x => x.fig_number === figNumber);
  if (!f) notFound();
  const { sets } = await k.inventory.usingSets([g.owner], 'minifigs', { fig_number: figNumber });
  return {
    item: {
      number: f.fig_number,
      name: f.fig_name,
      color_id: null,
      color_name: null,
      color_hex: null,
      category_name: null,
      quantity: f.quantity,
      image: f.image,
      total_quantity: f.total_quantity ?? f.quantity,
      is_spare: false,
      image_url: f.image_url,
      image_local: f.image_local,
    },
    sets: setsOf(sets),
  };
}

type UsingRow = { set_number: string; set_name?: string | null; quantity: number } & Parameters<typeof image>[0];

const setsOf = (rows: UsingRow[]) =>
  rows.map(s => ({
    set_number: s.set_number,
    name: s.set_name ?? null,
    quantity: s.quantity,
    image: image(s),
    set_name: s.set_name ?? null,
    image_url: s.image_url ?? null,
    image_local: s.image_local ?? null,
  }));

export async function guestParts(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/parts'>) {
  const r = await k.parts.readParts([g.owner], {
    search: q.search,
    search_also: q.search_also,
    color: q.color,
    category: q.category,
    spare: q.spare,
    order: q.order,
    exclude_manual: q.exclude_manual,
    with_sets: q.with_sets,
    page: q.page,
    page_size: q.page_size,
  });
  return {
    total: r.total,
    page: r.page_size ? (q.page ?? 1) : 1,
    page_size: r.page_size,
    parts: r.parts.map(guestPartRow),
  };
}

export async function guestPartColors(k: SharesContext, g: Guest) {
  const colors = await k.parts.partColors([g.owner]);
  return {
    colors: colors.map(c => ({
      color_name: c.color_name,
      color_hex: c.color_hex,
      unique_parts: Number(c.unique_parts),
      total_quantity: Number(c.total_quantity),
    })),
  };
}

export async function guestPartCategories(k: SharesContext, g: Guest) {
  const categories = await k.parts.partCategories([g.owner]);
  return {
    categories: categories.map(c => ({
      category_name: c.category_name,
      label: c.label,
      unique_parts: Number(c.unique_parts),
      total_quantity: Number(c.total_quantity),
    })),
  };
}

export async function guestPartStats(k: SharesContext, g: Guest) {
  const s = await k.parts.partStats([g.owner]);
  return {
    stats: {
      unique_parts: Number(s?.unique_parts ?? 0),
      unique_colors: Number(s?.unique_colors ?? 0),
      total_parts: Number(s?.total_parts ?? 0),
      manual_parts: Number(s?.manual_parts ?? 0),
    },
  };
}

type PieceRow = {
  quantity?: unknown;
  condition?: unknown;
  conditions?: unknown;
  image_url?: unknown;
  image_local?: unknown;
  avg_price?: unknown;
  acq_count?: unknown;
  used_count?: unknown;
  purchase_price?: unknown;
  unit_price?: unknown;
  avg_purchase_price?: unknown;
};

const count = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** The fields a manual part and a manual figure share, with purchase figures only where allowed. */
function guestPiece(r: PieceRow, g: Guest) {
  return {
    quantity: Number(r.quantity ?? 0),
    condition: text(r.condition),
    conditions: Array.isArray(r.conditions) ? r.conditions.map(String) : [],
    image_url: text(r.image_url),
    image_local: text(r.image_local),
    avg_price: amount(r.avg_price),
    acq_count: count(r.acq_count),
    used_count: count(r.used_count),
    purchase_price: ifPrices(g, amount(r.purchase_price)),
    unit_price: ifPrices(g, amount(r.unit_price)),
    avg_purchase_price: ifPrices(g, amount(r.avg_purchase_price)),
  };
}

export async function guestManualParts(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/parts/manual'>) {
  const { entries, ...page } = await k.parts.readManualParts([g.owner], g.owner, {
    search: q.search,
    searchAlso: q.search_also,
    page: q.page,
    page_size: q.page_size,
  });
  return {
    ...page,
    parts: entries.map(p => {
      const r = p as typeof p & Record<string, unknown>;
      return {
        ...guestPiece(r, g),
        part_number: String(r.part_number),
        bl_part_number: text(r.bl_part_number),
        part_name: text(r.part_name),
        color_id: Number(r.color_id ?? 0),
        color_name: text(r.color_name),
        color_hex: text(r.color_hex),
        category_name: text(r.category_name),
        created_at: ifPrices(g, isoTime(r.created_at)),
      };
    }),
  };
}

type FigRow = Awaited<ReturnType<SharesContext['minifigs']['readMinifigs']>>['figs'][number];

function guestMinifigRow(f: FigRow) {
  const r = f as FigRow & Record<string, unknown>;
  return {
    fig_number: f.fig_number,
    fig_name: f.fig_name,
    quantity: Number(f.total_quantity ?? f.quantity),
    condition: f.condition,
    image: image(f),
    total_quantity: count(f.total_quantity),
    conditions: Array.isArray(r.conditions) ? r.conditions.map(String) : [],
    source: String(r.source ?? 'set'),
    set_number: text(r.set_number),
    in_sets: text(r.in_sets),
    set_added_at: isoTime(r.set_added_at),
    image_url: f.image_url ?? null,
    image_local: f.image_local ?? null,
  };
}

export async function guestMinifigs(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/minifigs'>) {
  const r = await k.minifigs.readMinifigs([g.owner], {
    search: q.search,
    source: q.source || undefined,
    page: q.page,
    page_size: q.page_size,
  });
  return { total: r.total, figs: r.figs.map(guestMinifigRow) };
}

export async function guestMinifigStats(k: SharesContext, g: Guest) {
  const s = await k.minifigs.minifigStats([g.owner]);
  return { stats: { types: s.types, total_quantity: s.total_quantity, manual: s.manual } };
}

export async function guestManualMinifigs(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/minifigs/manual'>) {
  const all = await k.minifigs.readManualMinifigs([g.owner], g.owner, { search: q.search ?? null });
  const { entries, ...page } = pageFrom(all, q);
  return {
    ...page,
    figs: entries.map(f => {
      const r = f as typeof f & Record<string, unknown>;
      return {
        ...guestPiece(r, g),
        fig_number: String(r.fig_number),
        bl_fig_number: text(r.bl_fig_number),
        fig_name: text(r.fig_name),
      };
    }),
  };
}
