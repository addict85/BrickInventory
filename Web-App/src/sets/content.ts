/** Master data, parts and figure list of a set. */
import { proxyImageUrl } from '../images';
import { type RbSetPart, firstBlNumber } from '../externalSources';
import { findSetInScope } from './addSet';
import { isSparePart } from '../contract/input';
import { withVersion, withoutVersion } from '../contract/setNumber';
import { failDomain } from '../infra/errorTexts';
import * as repo from './repository/setDetail';
import type { CatalogPart, ListedPart, SetMaster } from './rows';
import { attempt, valueOr } from '../infra/result';
import { importParts } from './setContentImport';
import { aliasTarget } from './setNumbers';
import type { SetsContext } from './context';

/** null without an entry. */
export async function setInfo(k: SetsContext, setNumber: string): Promise<SetMaster | null> {
  return (await repo.setMaster(k.db, withVersion(setNumber))) ?? null;
}

/** What the asking account may learn about a number: only the Rebrickable CSV is everyone's catalog. A
 * capture row (placeholder or fetched later) exists because some account recorded the set, so a foreign one
 * answers like a never captured number; otherwise it would reveal another account's acquisition. */
export async function setInfoForAccount(k: SetsContext, uid: number, setNumber: string) {
  const n = (await aliasTarget(k, setNumber)) ?? withVersion(setNumber);
  const master = await setInfo(k, n);
  const foreign = !!(master?.placeholder || master?.captured) && !(await k.images.setNumberInScope(uid, n));
  if (!master || foreign) return { set_number: n, name: n, in_catalog: false as const };
  const { placeholder: _placeholder, captured: _captured, ...row } = master;
  return { set_number: n, ...row, name: row.name || n, in_catalog: true as const };
}

function catalogForSet(k: SetsContext, setNumber: string): Promise<CatalogPart[]> {
  return repo.catalogPartsForSet(k.db, withVersion(setNumber));
}

/** Unpaged; the page fields are there because the app shares them with the inventory's parts list. */
const onePage = (n: number) => ({ total: n, page: 1, page_size: n });

const SOURCE_DISRUPTED = 'quelle_gestoert';

/** If Rebrickable is disrupted, the response says so; an empty list would mean "the set has no parts". */
async function partsFromRebrickable(k: SetsContext, n: string, bare: string) {
  const fetched = await attempt('sets:all-parts-of-set', k.catalog.allSetParts(n));
  const rb =
    fetched.ok && fetched.value ? fetched : await attempt('sets:all-parts-of-set', k.catalog.allSetParts(bare));
  if (!rb.ok) return rb;
  const parts: ListedPart[] = (rb.value || []).map((r: RbSetPart) => ({
    part_number: r.part.part_num,
    bl_part_number: firstBlNumber(r.part.external_ids) || r.part.part_num,
    part_name: r.part.name || r.part.part_num,
    color_id: r.color.id,
    color_name: r.color.name || '',
    color_hex: r.color.rgb || null,
    rb_image_url: r.part.part_img_url || null,
    total_quantity: r.quantity,
    is_spare: !!r.is_spare,
  }));
  return { ok: true as const, value: parts };
}

function mergedRows(parts: ListedPart[], catalog: Map<string, CatalogPart>) {
  // The key is the Rebrickable number including color: mold variants often share a BrickLink number and
  // must not merge.
  const rows = new Map<
    string,
    {
      part_number: string;
      bl_part_number: string;
      part_name: string;
      color_id: number;
      bl_color_id: number | null;
      color_name: string;
      color_hex: string | null;
      image_url: string | null;
      total_quantity: number;
      is_spare: boolean;
    }
  >();
  for (const p of parts) {
    const key = `${p.part_number}|${p.color_id}`;
    const cat = catalog.get(key);
    const quantity = parseInt(String(p.total_quantity), 10) || 0;
    const image = cat?.image_local || (cat?.image_url ? proxyImageUrl(cat.image_url) : null) || p.rb_image_url || null;
    const found = rows.get(key);
    if (found) {
      found.total_quantity += quantity;
      continue;
    }
    rows.set(key, {
      part_number: p.part_number,
      bl_part_number: cat?.bl_part_number || p.bl_part_number || p.part_number,
      part_name: cat?.part_name || p.part_name || p.part_number,
      color_id: p.color_id,
      bl_color_id: p.bl_color_id ?? null,
      color_name: cat?.color_name || p.color_name || '',
      color_hex: cat?.color_hex || p.color_hex || null,
      image_url: image,
      total_quantity: quantity,
      is_spare: isSparePart(p.is_spare),
    });
  }
  return rows;
}

async function partListForSet(k: SetsContext, setNum: string, enrich: (sn: string) => Promise<unknown>) {
  const n = withVersion(setNum),
    bare = withoutVersion(n);
  const invId = await k.catalog.newestInventory(setNum);
  let parts: ListedPart[] = [];
  let source = 'db';
  if (invId) {
    parts = await repo.inventoryPartsForSet(k.db, invId);
  }
  if (!parts.length) {
    source = 'api';
    const rb = await partsFromRebrickable(k, n, bare);
    if (rb.ok) parts = rb.value;
    else {
      // Nobody to ask: the parts stored when the set was imported still are its list.
      parts = (await catalogForSet(k, setNum)).filter(p => !p.is_spare);
      source = 'db';
      if (!parts.length) {
        // Trying again never helps without a key: the page then names the remedy instead.
        const code = (await k.externalSources.sources.getRbKey()) ? {} : { code: 'rebrickable_key_missing' };
        return { parts: [], source: SOURCE_DISRUPTED, error: rb.error.reason, ...code, ...onePage(0) };
      }
    }
  }
  if (!parts.length) return { parts: [], source: 'not_found', ...onePage(0) };

  const catalog = new Map<string, CatalogPart>();
  const remember = (rows: CatalogPart[]) => {
    for (const r of rows) catalog.set(`${r.part_number}|${r.color_id}`, r);
  };
  remember(await catalogForSet(k, setNum));
  if (parts.some(p => !catalog.has(`${p.part_number}|${p.color_id}`))) {
    await attempt('sets:enrichSetParts', enrich(setNum));
    remember(await catalogForSet(k, setNum));
  }

  const rows = mergedRows(parts, catalog);
  await attempt(
    `sets:bilder einstellen ${setNum}`,
    k.jobQueue.enqueue('images', { set_number: setNum }, { key: `images:${n}`, maxAttempts: 3 }),
  );
  return { parts: [...rows.values()], source, ...onePage(rows.size) };
}

/** Whatever did not come from the catalog is written in by a follow-up run. */
export async function minifigListForSet(k: SetsContext, setNum: string) {
  const n = withVersion(setNum),
    bare = withoutVersion(n);
  const output = (f: {
    fig_number: string;
    fig_name?: string | null;
    quantity?: number | null;
    image_url?: string | null;
  }) => ({
    fig_number: f.fig_number,
    fig_name: f.fig_name || f.fig_number,
    quantity: f.quantity || 1,
    total_quantity: f.quantity || 1,
    image_url: proxyImageUrl(f.image_url),
    // The same shape as a figure of the inventory, without conditions and owners.
    source: 'set',
    conditions: [] as string[],
    owners: [] as { id: number; username: string }[],
  });

  const catalog = await k.catalogSync.minifigsFromCatalog(setNum);
  if (catalog.length) return { figs: catalog.map(output), source: 'catalog' };

  type Fig = { fig_number: string; fig_name: string | null; quantity: number; image_url: string | null };
  let figs: Fig[] = [];
  const invId = await k.catalog.newestInventory(setNum);
  if (invId) {
    figs = await repo.inventoryMinifigsForSet(k.db, invId);
  }
  if (!figs.length) {
    const fetched = await attempt('sets:getSetMinifigs', k.externalSources.sources.getSetMinifigs(n));
    const rb =
      fetched.ok && fetched.value
        ? fetched
        : await attempt('sets:getSetMinifigs', k.externalSources.sources.getSetMinifigs(bare));
    if (!rb.ok) return { figs: [], source: SOURCE_DISRUPTED, error: rb.error.reason };
    figs = rb.value || [];
  }
  if (!figs.length) return { figs: [], source: 'not_found' };
  setImmediate(() => {
    void attempt('sets:store-minifig-catalog', storeSetMinifigs(k, n, figs));
  });
  return { figs: figs.map(output), source: 'csv_cache' };
}

async function storeSetMinifigs(
  k: SetsContext,
  n: string,
  figs: Array<{ fig_number: string; fig_name: string | null; quantity: number; image_url: string | null }>,
) {
  const imageOf = async (f: (typeof figs)[number]) =>
    f.image_url ||
    valueOr(await attempt('sets:minifig-info', k.externalSources.sources.getMinifigInfo(f.fig_number)), null)
      ?.image_url ||
    null;
  const images = await mapLimited(figs, MINIFIG_INFO_PARALLEL, imageOf);
  await k.catalogPieces.rememberMinifigs(
    figs.map((f, i) => ({ figNumber: f.fig_number, figName: f.fig_name, imageUrl: images[i] ?? null })),
  );
  await k.catalogPieces.rememberSetMinifigs(
    n,
    figs.map(f => ({ figNumber: f.fig_number, quantity: f.quantity })),
  );
}

/** Rebrickable throttles per key: a few lookups at once, not one per figure of a large set. */
const MINIFIG_INFO_PARALLEL = 4;

async function mapLimited<T, R>(items: T[], limit: number, f: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Only for sets in scope and throttled: every import can cost Rebrickable quota. */
export async function importPartsForSet(
  k: SetsContext,
  uid: number,
  sn: string,
): Promise<{ count: number; pieces: number }> {
  const set = await findSetInScope(k, uid, sn);
  if (!set) failDomain('not_found', 'set_not_found');
  const tick = await k.account.countRequest('parts-import', `account:${uid}`, 60 * 60 * 1000);
  if (tick.count > 30) failDomain('too_many', 'too_many_requests', { minutes: tick.waitMin });
  return importParts(k, set.set_number, set.owner_user_id);
}

/** The route does not know the parts' job path; without an inventory the job process enriches. */
export function partListWithEnrichment(k: SetsContext, setNum: string) {
  return partListForSet(k, setNum, sn => k.catalogSync.enrichSetParts(sn));
}
