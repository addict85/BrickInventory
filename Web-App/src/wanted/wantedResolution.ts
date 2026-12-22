/** Map the wanted list's BL numbers to Rebrickable numbers: first locally
 * (mappings, catalog), then via Rebrickable, finally the manual corrections. */
import { RebrickableLocked } from '../externalSources';
import { reportError } from '../infra/error';
import type { WantedKind, WantedItem } from './wantedParser';
import type { WantedContext } from './context';

export type Confidence =
  | 'mapped'
  | 'same_number'
  /** The number appears like this in the Rebrickable catalog — probably, not certainly. */
  | 'catalog_match'
  /** Mapped AND confirmed (external_ids.BrickLink); a level of its own, so that the
   * report shows what a fetch cost. */
  | 'rebrickable'
  /** Entered by hand — a level of its own, so that the report does not claim the
   * catalog delivered what someone typed. */
  | 'corrected';

export interface Resolution {
  items: WantedItem;
  rbId: string | null;
  rbColor: number | null;
  /** Travel along, because the parts list reads the color name from the row. */
  rbColorName: string | null;
  rbColorHex: string | null;
  confidence: Confidence | null;
  colorPending: boolean;
}

/** The account's own mapping beats a shared one; a mapping by BL number beats a same-number guess. */
function bestMappings(rows: Awaited<ReturnType<WantedContext['wantedList']['mappings']>>) {
  const mapping = new Map<string, { rbId: string; confidence: Confidence }>();
  const own = new Set<string>();
  for (const row of rows) {
    const key = `${row.type}:${row.bl_id ?? row.rb_id}`;
    const level: Confidence = row.bl_id ? 'mapped' : 'same_number';
    const already = mapping.get(key);
    if (row.own) own.add(key);
    else if (own.has(key)) continue;
    if (!already || (already.confidence !== 'mapped' && level === 'mapped')) {
      mapping.set(key, { rbId: row.rb_id, confidence: level });
    }
  }
  return mapping;
}

/** Without a third-party fetch; the three levels stay separate because they are differently
 * certain. */
export async function resolveLocalOn(
  k: WantedContext,
  item: WantedItem[],
  uid: number | null = null,
): Promise<Resolution[]> {
  if (!item.length) return [];

  // Three queries for the whole list instead of one per item.
  const numbers = [...new Set(item.map(p => p.blId))];
  const colors = [...new Set(item.map(p => p.blColor).filter((f): f is number => f !== null))];

  const mapping = bestMappings(await k.wantedList.mappings(numbers, uid));

  const catalog = new Set<string>();
  for (const kind of ['part', 'fig', 'set'] as const) {
    for (const n of await k.wantedList.numbersInCatalog(kind, numbers)) catalog.add(`${kind}:${n}`);
  }

  const colorMap = new Map<number, { id: number; name: string | null; hex: string | null }>();
  for (const row of await k.wantedList.colorsToBlColors(colors)) {
    colorMap.set(Number(row.bl_color_id), {
      id: Number(row.id),
      name: row.name ?? null,
      hex: row.rgb ?? null,
    });
  }

  return item.map(p => {
    const hits =
      mapping.get(`${p.kind}:${p.blId}`) ??
      (catalog.has(`${p.kind}:${p.blId}`) ? { rbId: p.blId, confidence: 'catalog_match' as const } : null);
    const rbId = hits?.rbId ?? null;
    const confidence = hits?.confidence ?? null;
    const color = p.blColor === null ? null : (colorMap.get(p.blColor) ?? null);
    return {
      items: p,
      rbId,
      rbColor: color?.id ?? null,
      rbColorName: color?.name ?? null,
      rbColorHex: color?.hex ?? null,
      confidence,
      colorPending: rbId !== null && p.blColor !== null && color === null,
    };
  });
}

/** Rebrickable is the only direct path from BL to RB numbers. */
export type RebrickableAbort = 'quota' | 'no_key' | 'failure';
/** Two phases, because the Rebrickable fetches take much longer. */
export type WantedProgress = {
  phase: 'rebrickable' | 'write';
  done: number;
  total: number;
};

/** An error other than "unknown" also affects all following items; the report names the reason
 * instead of silently counting them as "not found". */
async function askRebrickable(k: WantedContext, blId: string): Promise<string | null | { aborted: RebrickableAbort }> {
  try {
    return await k.externalSources.sources.blPartToRb(blId);
  } catch (e) {
    if (!(e instanceof RebrickableLocked)) reportError('wanted:rebrickable', e);
    return { aborted: e instanceof RebrickableLocked ? e.reason : 'failure' };
  }
}

export async function resolveViaRebrickableOn(
  k: WantedContext,
  up: Resolution[],
  limit = 250,
  progress?: (state: WantedProgress) => void,
): Promise<{
  up: Resolution[];
  asked: number;
  found: number;
  filterIneffective: boolean;
  aborted?: RebrickableAbort;
}> {
  let asked = 0,
    found = 0;

  const result = [...up];
  // Exactly the conditions of the loop below, otherwise the bar counts against
  // a different number than it fills.
  const total = Math.min(limit, result.filter(a => a.rbId === null && a.items.kind === 'part').length);
  for (let i = 0; i < result.length; i++) {
    const a = result[i]!;
    if (a.rbId !== null) continue;
    if (a.items.kind !== 'part') continue;
    if (asked >= limit) break;

    asked++;
    const rbId = await askRebrickable(k, a.items.blId);
    if (typeof rbId === 'object' && rbId !== null) {
      return {
        up: result,
        asked,
        found,
        filterIneffective: k.externalSources.sources.blFilterIneffective(),
        aborted: rbId.aborted,
      };
    }
    if (rbId) {
      found++;
      result[i] = { ...a, rbId, confidence: 'rebrickable' };
    }
    // After the fetch: "37 of 50" means 37 done.
    progress?.({ phase: 'rebrickable', done: asked, total });
  }
  return { up: result, asked, found, filterIneffective: k.externalSources.sources.blFilterIneffective() };
}

/** Addressed via the index: the same number may appear several times in the list. */
export interface Correction {
  index: number;
  /** Cross-check — must match the item at [index]. */
  bl_id: string;
  kind: WantedKind;
  rb_id?: string | null | undefined;
  rb_color?: number | null | undefined;
  /** The values from the file, changed by hand, so that a typo does not force
   * reading the file in again. */
  quantity?: number | undefined;
  /** null means "the account's default". */
  condition?: string | null | undefined;
  /** null means "none, fetch the market price". */
  purchase_price?: number | null | undefined;
}

type Description = { name: string | null; image: string | null; guessed: boolean };
type Wanted = { i: number; nr: string; guessed: boolean };

/** `guessed` only on a find: calling an empty row "guessed" would be a claim about nothing. */
function describeFound(
  byNumber: Map<string, { name?: string | null; image?: string | null }>,
  items: Wanted[],
  out: Map<number, Description>,
): void {
  for (const x of items) {
    const row = byNumber.get(x.nr);
    const name = row?.name ?? null,
      image = row?.image ?? null;
    out.set(x.i, { name, image, guessed: x.guessed && !!(name || image) });
  }
}

async function describeParts(
  k: WantedContext,
  parts: (Wanted & { color: number | null })[],
  out: Map<number, Description>,
): Promise<void> {
  const rows = await k.wantedList.partsDescription([...new Set(parts.map(t => t.nr))]);
  const afterNumber = new Map(rows.map(row => [row.part_number, row]));
  const pairs = parts.filter(t => t.color !== null);
  const images = new Map<string, string>();
  if (pairs.length) {
    const colorRows = await k.wantedList.partColorImages(
      pairs.map(t => t.nr),
      pairs.map(t => t.color as number),
    );
    for (const row of colorRows) if (row.image) images.set(`${row.part_number}|${row.color_id}`, row.image);
  }
  for (const t of parts) {
    const row = afterNumber.get(t.nr);
    const name = row?.name ?? null;
    const image = images.get(`${t.nr}|${t.color}`) || row?.image_generic || null;
    out.set(t.i, { name, image, guessed: t.guessed && !!(name || image) });
  }
}

/** Three queries for the whole list, not one per item. */
export async function describeItem(
  k: WantedContext,
  up: Resolution[],
): Promise<Map<number, { name: string | null; image: string | null; guessed: boolean }>> {
  const out = new Map<number, { name: string | null; image: string | null; guessed: boolean }>();

  // Without a Rebrickable number the BrickLink number serves as the key.
  const parts: { i: number; nr: string; color: number | null; guessed: boolean }[] = [];
  const minifigs: { i: number; nr: string; guessed: boolean }[] = [];
  const sets: { i: number; nr: string; guessed: boolean }[] = [];
  up.forEach((a, i) => {
    const nr = a.rbId ?? a.items.blId;
    const guessed = a.rbId === null;
    if (!nr) return;
    if (a.items.kind === 'part') parts.push({ i, nr, color: a.rbColor, guessed });
    else if (a.items.kind === 'fig') minifigs.push({ i, nr, guessed });
    else sets.push({ i, nr, guessed });
  });

  if (parts.length) await describeParts(k, parts, out);
  if (minifigs.length) {
    const rows = await k.wantedList.minifigsDescription([...new Set(minifigs.map(f => f.nr))]);
    describeFound(new Map(rows.map(row => [row.fig_number, { name: row.fig_name, image: row.image }])), minifigs, out);
  }
  if (sets.length) {
    const rows = await k.wantedList.setsDescription([...new Set(sets.map(x => x.nr))]);
    describeFound(new Map(rows.map(row => [row.set_number, row])), sets, out);
  }
  return out;
}

const REJECT = Symbol('reject');

function correctedQuantity(old: number, wish: Correction['quantity']): number | typeof REJECT {
  if (wish === undefined) return old;
  const m = Math.trunc(Number(wish));
  return !Number.isFinite(m) || m < 1 ? REJECT : m;
}

/** null/'' means "the account's default" like CONDITION=X; anything other than N/U
 * is an error, not "any". */
function correctedCondition(
  old: Resolution['items']['condition'],
  wish: Correction['condition'],
): Resolution['items']['condition'] | typeof REJECT {
  if (wish === undefined) return old;
  if (wish === null || wish === '') return null;
  return wish === 'N' || wish === 'U' ? wish : REJECT;
}

/** 0 means "none", like MAXPRICE in the reader. */
function correctedMaxPrice(old: number | null, wish: Correction['purchase_price']): number | null | typeof REJECT {
  if (wish === undefined) return old;
  if (wish === null || (wish as unknown) === '') return null;
  const p = Number(wish);
  if (!Number.isFinite(p) || p < 0) return REJECT;
  return p > 0 ? p : null;
}

/** `undefined` means "not touched", `null` "explicitly cleared" — otherwise a correction of the
 * color would delete the number as well. */
function correctedNumber(a: Resolution, k: Correction) {
  return {
    rbId: k.rb_id === undefined ? a.rbId : k.rb_id || null,
    rbColor: k.rb_color === undefined ? a.rbColor : (k.rb_color ?? null),
  };
}

function itemDiffers(
  was: Resolution['items'],
  now: Pick<Resolution['items'], 'quantity' | 'condition' | 'maxPrice'>,
): boolean {
  return now.quantity !== was.quantity || now.condition !== was.condition || now.maxPrice !== was.maxPrice;
}

/** One correction applied to its item: `reject` for a foreign item or an unusable value (instead of
 * silently bending it into shape: quantity 0 is a typo, not a 1), `same` when nothing changes. */
function corrected(a: Resolution | undefined, k: Correction): Resolution | 'reject' | 'same' {
  if (!a || a.items.kind !== k.kind || a.items.blId !== k.bl_id) return 'reject';
  const { rbId, rbColor } = correctedNumber(a, k);
  const quantity = correctedQuantity(a.items.quantity, k.quantity);
  const condition = correctedCondition(a.items.condition, k.condition);
  const maxPrice = correctedMaxPrice(a.items.maxPrice, k.purchase_price);
  if (quantity === REJECT || condition === REJECT || maxPrice === REJECT) return 'reject';

  const numberChanged = rbId !== a.rbId || rbColor !== a.rbColor;
  const itemChanged = itemDiffers(a.items, { quantity, condition, maxPrice });
  if (!numberChanged && !itemChanged) return 'same';
  const sameColor = rbColor === a.rbColor;
  return {
    ...a,
    rbId,
    rbColor,
    ...(itemChanged ? { items: { ...a.items, quantity, condition, maxPrice } } : {}),
    // The color name belonged to the old number and is fetched again below.
    rbColorName: sameColor ? a.rbColorName : null,
    rbColorHex: sameColor ? a.rbColorHex : null,
    // `corrected` only for a changed number: the level decides whether the
    // mapping is remembered; a changed quantity says nothing about the number.
    confidence: numberChanged ? ('corrected' as const) : a.confidence,
    colorPending: rbId !== null && a.items.blColor !== null && rbColor === null,
  };
}

/** Every correction is checked against kind and number at the index, otherwise after a file change
 * it would silently act on a foreign item. */
export function applyCorrections(
  up: Resolution[],
  corrections: Correction[],
): { up: Resolution[]; applied: number; rejected: Correction[] } {
  const result = [...up];
  const rejected: Correction[] = [];
  let applied = 0;
  for (const k of corrections) {
    const next = corrected(result[k.index], k);
    if (next === 'reject') rejected.push(k);
    else if (next !== 'same') {
      result[k.index] = next;
      applied++;
    }
  }
  return { up: result, applied, rejected };
}

/** A color entered by hand was not part of the resolution; without
 * this step it would go to the creator without a name. */
export async function backfillColors(k: WantedContext, up: Resolution[]): Promise<Resolution[]> {
  const open = up.filter(a => a.rbColor !== null && a.rbColorName === null).map(a => a.rbColor as number);
  if (!open.length) return up;
  const rows = await k.wantedList.colorsToIds([...new Set(open)]);
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  return up.map(a => {
    if (a.rbColor === null || a.rbColorName !== null) return a;
    const row = byId.get(a.rbColor);
    return row ? { ...a, rbColorName: row.name ?? null, rbColorHex: row.rgb ?? null } : a;
  });
}
