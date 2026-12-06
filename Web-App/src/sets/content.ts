/** Master data, parts and figure list of a set. */
import { proxyImageUrl } from '../images';
import { type RbSetPart, firstBlNumber } from '../externalSources';
import { findSetInScope } from './addSet';
import { isSparePart } from '../infra/validate';
import { withVersion, withoutVersion } from '../contract/setNumber';
import { failDomain } from '../infra/errorTexts';
import * as repo from './repository/setDetail';
import type { CatalogPart, ListedPart, SetMaster } from './rows';
import { attempts, valueOr } from '../infra/result';
import { importParts } from './setContentImport';
import { aliasTarget } from './setNumbers';
import type { SetsContext } from './context';

/** null without an entry. */
export async function setInfo(sk: SetsContext, setNumber: string): Promise<SetMaster | null> {
  return (await repo.setMaster(sk.db, withVersion(setNumber))) ?? null;
}

/** What the asking account may learn about a number: a foreign placeholder
 * answers like a never captured number, otherwise it would reveal another account's acquisition. */
export async function setInfoForAccount(sk: SetsContext, uid: number, setNumber: string) {
  const n = (await aliasTarget(sk, setNumber)) ?? withVersion(setNumber);
  const master = await setInfo(sk, n);
  const foreignPlaceholder = !!master?.placeholder && !(await sk.images.setNumberInScope(uid, n));
  if (!master || foreignPlaceholder) return { set_number: n, name: n, in_catalog: false as const };
  const { placeholder: _placeholder, ...row } = master;
  return { set_number: n, ...row, name: row.name || n, in_catalog: true as const };
}

function catalogOfSets(sk: SetsContext, setNumber: string): Promise<CatalogPart[]> {
  return repo.catalogPartsOfSets(sk.db, withVersion(setNumber));
}

/** Unpaged; the page fields are there because the app shares them with the inventory's parts list. */
const onePage = (n: number) => ({ total: n, page: 1, page_size: n });

export const SOURCE_DISRUPTED = 'quelle_gestoert';

/** If Rebrickable is disrupted, the response says so; an empty list would mean "the set has no parts". */
async function partsFromRebrickable(sk: SetsContext, n: string, bare: string) {
  const fetched = await attempts('sets:all-parts-of-set', sk.catalog.allSetParts(n));
  const rb =
    fetched.ok && fetched.value ? fetched : await attempts('sets:all-parts-of-set', sk.catalog.allSetParts(bare));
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

export async function partListOfSets(sk: SetsContext, setNum: string, enrich: (sn: string) => Promise<unknown>) {
  const n = withVersion(setNum),
    bare = withoutVersion(n);
  const invId = await sk.catalog.newestInventory(setNum);
  let parts: ListedPart[] = [];
  let source = 'db';
  if (invId) {
    parts = await repo.inventoryPartsOfSets(sk.db, invId);
  }
  if (!parts.length) {
    source = 'api';
    const rb = await partsFromRebrickable(sk, n, bare);
    if (!rb.ok) return { parts: [], source: SOURCE_DISRUPTED, error: rb.error.reason, ...onePage(0) };
    parts = rb.value;
  }
  if (!parts.length) return { parts: [], source: 'not_found', ...onePage(0) };

  const catalog = new Map<string, CatalogPart>();
  const remember = (rows: CatalogPart[]) => {
    for (const r of rows) catalog.set(`${r.part_number}|${r.color_id}`, r);
  };
  remember(await catalogOfSets(sk, setNum));
  if (parts.some(p => !catalog.has(`${p.part_number}|${p.color_id}`))) {
    await attempts('sets:enrichSetParts', enrich(setNum));
    remember(await catalogOfSets(sk, setNum));
  }

  const rows = mergedRows(parts, catalog);
  await attempts(
    `sets:bilder einstellen ${setNum}`,
    sk.jobQueue.placeJobOne('images', { set_number: setNum }, { key: `images:${n}`, maxAttempts: 3 }),
  );
  return { parts: [...rows.values()], source, ...onePage(rows.size) };
}

/** Whatever did not come from the catalog is written in by a follow-up run. */
export async function minifigsListOfSets(sk: SetsContext, setNum: string) {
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

  const catalog = await sk.catalogSync.minifigsFromCatalog(setNum);
  if (catalog.length) return { figs: catalog.map(output), source: 'catalog' };

  type Fig = { fig_number: string; fig_name: string | null; quantity: number; image_url: string | null };
  let figs: Fig[] = [];
  const invId = await sk.catalog.newestInventory(setNum);
  if (invId) {
    figs = await repo.inventoryMinifigsOfSets(sk.db, invId);
  }
  if (!figs.length) {
    const fetched = await attempts('sets:getSetMinifigs', sk.externalSources.sources.getSetMinifigs(n));
    const rb =
      fetched.ok && fetched.value
        ? fetched
        : await attempts('sets:getSetMinifigs', sk.externalSources.sources.getSetMinifigs(bare));
    if (!rb.ok) return { figs: [], source: SOURCE_DISRUPTED, error: rb.error.reason };
    figs = rb.value || [];
  }
  if (!figs.length) return { figs: [], source: 'not_found' };
  setImmediate(() => {
    void attempts('sets:store-minifig-catalog', storeSetMinifigs(sk, n, figs));
  });
  return { figs: figs.map(output), source: 'csv_cache' };
}

async function storeSetMinifigs(
  k: SetsContext,
  n: string,
  figs: Array<{ fig_number: string; fig_name: string | null; quantity: number; image_url: string | null }>,
) {
  for (const f of figs) {
    let image = f.image_url || null;
    if (!image)
      image =
        valueOr(await attempts('sets:minifig-info', k.externalSources.sources.getMinifigInfo(f.fig_number)), null)
          ?.image_url || null;
    await k.catalog.rememberMinifig(f.fig_number, f.fig_name, image);
    await k.catalog.rememberSetMinifigs(n, [{ figNumber: f.fig_number, quantity: f.quantity }]);
  }
}

/** Only for sets in scope and throttled: every import can cost Rebrickable quota. */
export async function importPartsOfSets(
  sk: SetsContext,
  uid: number,
  sn: string,
): Promise<{ count: number; pieces: number }> {
  const set = await findSetInScope(sk, uid, sn);
  if (!set) failDomain('not_found', 'set_not_found');
  const tick = await sk.account.countRequest('teile-import', `konto:${uid}`, 60 * 60 * 1000);
  if (tick.count > 30) failDomain('too_many', 'too_many_requests', { minutes: tick.waitMin });
  return importParts(sk, set.set_number, set.owner_user_id);
}

/** The route does not know the parts' job path; without an inventory the job process enriches. */
export function partListWithRework(sk: SetsContext, setNum: string) {
  return partListOfSets(sk, setNum, sn => sk.catalogSync.enrichSetParts(sn));
}
