/** Fills set_parts_catalog from the Rebrickable API so that a set's parts list
 * has names and images. loadSetImages.ts loads images in the background; until
 * then the CDN address applies. */
import { withVersion } from '../contract/setNumber';
import { firstBlNumber } from '../externalSources';
import type * as repo from './repository/partsEnrichment';
import { NO_COLOR } from '../contract/input';
import type { SetPartRow } from '../catalog';
import type { CatalogSyncContext } from './context';
import { log } from '../infra/log';

async function enrichSetParts(k: CatalogSyncContext, setNumber: string) {
  const n = withVersion(setNumber);

  const invId = await k.catalog.newestInventory(setNumber);
  if (!invId) return;

  const csvParts = await k.partsEnrichment.partsOfInventory(invId);
  if (!csvParts.length) return;

  const inCatalog = new Set((await k.partsEnrichment.setPartsCatalog(n)).map(r => `${r.part_number}|${r.color_id}`));
  // The ROW in bl_mapping counts, not its value: empty means "looked up, no differing number".
  // Only parts not yet in the set's catalog or never looked up — every fetch costs quota.
  const lookedUp = new Set((await k.partsEnrichment.blMappings(csvParts.map(p => p.part_num))).map(r => r.rb_id));
  const missing = csvParts.filter(
    p => !inCatalog.has(`${p.part_num}|${p.color_id ?? NO_COLOR}`) || !lookedUp.has(p.part_num),
  );

  if (!missing.length) return;

  if (!(await k.externalSources.sources.getRbKey())) {
    log.info('[parts-enrich] No API key');
    return;
  }

  const apiParts = await fetchApiParts(k, n);
  await supplementBlNumbers(k, apiParts, [...new Set(csvParts.map(p => p.part_num))]);
  await rememberPartsForSet(k, n, csvParts, apiParts);
  await supplementSetMinifigs(k, n);
}

type ApiPart = {
  part_name: string | null;
  bl_part_num: string | null;
  image_url: string | null;
  color_name: string | null;
  color_hex: string | null;
};

/** The set's parts according to Rebrickable, per "part_num|color_id". */
async function fetchApiParts(k: CatalogSyncContext, n: string): Promise<Record<string, ApiPart>> {
  const apiParts: Record<string, ApiPart> = {};
  for await (const item of k.externalSources.sources.setParts(n)) {
    const p = item.part,
      c = item.color;
    apiParts[`${p.part_num}|${c.id}`] = {
      part_name: p.name ?? null,
      bl_part_num: firstBlNumber(p.external_ids),
      image_url: p.part_img_url || null,
      color_name: c.name ?? null,
      color_hex: c.rgb ?? null,
    };
  }
  return apiParts;
}

/** All numbers from the CSV, not only from the API response: that may be
 * incomplete. */
async function supplementBlNumbers(
  k: CatalogSyncContext,
  apiParts: Record<string, ApiPart>,
  partNumbers: string[],
): Promise<void> {
  for await (const { parts } of k.externalSources.sources.partsByNumbers(partNumbers)) {
    const found = parts.filter((p): p is { partNumber: string; blNumber: string } => !!p.blNumber);
    for (const { partNumber, blNumber } of found) {
      for (const key of Object.keys(apiParts))
        if (key.startsWith(`${partNumber}|`)) apiParts[key]!.bl_part_num = blNumber;
    }
    await k.bricklink.rememberBlNumbers(
      'part',
      found.map(p => ({ rbId: p.partNumber, blId: p.blNumber })),
    );
  }
}

/** Three statements for the whole set instead of four per part. */
async function rememberPartsForSet(
  k: CatalogSyncContext,
  n: string,
  csvParts: repo.InventoryPart[],
  apiParts: Record<string, ApiPart>,
): Promise<void> {
  const blMap = new Map<string, string | null>();
  for (const r of await k.partsEnrichment.blMappings(csvParts.map(p => p.part_num))) blMap.set(r.rb_id, r.bl_id);

  const rows: SetPartRow[] = csvParts.map(p => {
    // Rebrickable names a colorless part with NO_COLOR, the CSV sometimes with NULL.
    const colorId = p.color_id ?? NO_COLOR;
    const info: Partial<ApiPart> = apiParts[`${p.part_num}|${colorId}`] ?? {};
    return {
      partNumber: p.part_num,
      // No name without a Rebrickable response — the part number does not belong in the catalog as a verified name.
      partName: info.part_name ?? null,
      category: null,
      colorId,
      colorName: info.color_name ?? null,
      colorHex: info.color_hex ?? null,
      imageUrl: info.image_url ?? null,
      imageLocal: null,
      quantity: p.quantity || 1,
      isSpare: false,
      blNumber: info.bl_part_num || blMap.get(p.part_num) || null,
    };
  });
  await k.catalogPieces.rememberSetPartRows(n, rows);
  // Into the MAPPING: the number belongs to the part, not to set, part and color.
  await k.bricklink.rememberBlNumbers(
    'part',
    rows.map(r => ({ rbId: r.partNumber, blId: r.blNumber ?? '' })),
  );
}

async function supplementSetMinifigs(k: CatalogSyncContext, n: string): Promise<void> {
  if (await k.partsEnrichment.minifigsInSetCatalog(n)) return;
  const figs = await k.externalSources.sources.setMinifigs(n);
  if (!figs.length) return;
  await k.catalogPieces.rememberMinifigs(figs);
  await k.catalogPieces.rememberSetMinifigs(n, figs);
}

/** Only numbers that were never looked up go to the API; the BrickLink number is remembered per part. */
async function lookUpBlNumbers(k: CatalogSyncContext, partNums: Set<string>): Promise<void> {
  const known = new Set((await k.partsEnrichment.blMappings([...partNums])).map(r => r.rb_id));
  const needsBl = [...partNums].filter(pn => !known.has(String(pn)));
  for await (const { parts } of k.externalSources.sources.partsByNumbers(needsBl)) {
    await k.bricklink.rememberBlNumbers(
      'part',
      parts.map(p => ({ rbId: p.partNumber, blId: p.blNumber || p.partNumber })),
    );
  }
}

async function enrichSetMinifigs(k: CatalogSyncContext, setNumber: string) {
  const n = withVersion(setNumber);
  if (!(await k.externalSources.sources.getRbKey())) return;

  const figs = await k.partsEnrichment.minifigsForSet(n);
  if (!figs.length) return;
  // The newest inventory per figure, all figures in one query.
  const figParts = await k.partsEnrichment.partsOfNewestInventories(figs.map(f => f.fig_number));
  if (!figParts.length) return;

  await lookUpBlNumbers(k, new Set(figParts.map(p => p.part_num)));
  // Without the BrickLink number: it is stored once per part in bl_mapping.
  await k.catalogPieces.rememberSetPartQuantities(
    figParts.map(p => ({ setNumber: p.set_num, partNumber: p.part_num, colorId: p.color_id, quantity: p.quantity })),
  );
}

export { enrichSetParts, enrichSetMinifigs };
// Re-exported: the area and the image follow-up reach the image download through the module
// they already use for enrichment.
export { downloadImage, downloadSetImages } from './loadSetImages';
export { redownloadMissingImages } from './reloadImages';
