import { logAndContinue } from '../infra/error';
import { withVersion } from '../contract/setNumber';
import type { CatalogRow } from './rows';
import type { MinifigsContext } from './context';
export type { CatalogRow } from './rows';

function catalogParts(k: MinifigsContext, figNumber: string): Promise<CatalogRow[]> {
  return k.minifigParts.catalogPartsOfMinifig(figNumber);
}

/** If BrickLink numbers are missing, enrichment runs before the response; a follow-up
 * job loads the images afterwards so the response doesn't wait on them. */
export async function partsOfMinifig(k: MinifigsContext, figNumber: string) {
  // Minifigs carry no version suffix, but a 'fig-' prefix instead.
  // A read error is not "unknown minifig" (not_found): it is rethrown.
  const invId = await k.catalog.inventoryForCandidates([figNumber, figNumber.replace('fig-', '')]);
  if (!invId) return { parts: [], source: 'not_found' };

  const partRows = await k.minifigParts.inventoryPartsOfMinifig(invId);

  let catalogRows = await catalogParts(k, figNumber);
  if (!catalogRows.length || catalogRows.some(r => !r.bl_part_number || r.bl_part_number === r.part_number)) {
    const parentSet = await k.minifigParts.setWithMinifig(figNumber);
    const enrich = parentSet
      ? k.catalogSync.enrichSetMinifigs(parentSet.set_number)
      : k.catalogSync.enrichSetParts(figNumber);
    await enrich.catch(logAndContinue('figs:enrich'));
    catalogRows = await catalogParts(k, figNumber);
  }
  const byPart = new Map(catalogRows.map(r => [`${r.part_number}|${r.color_id}`, r]));
  const parts = partRows.map(p => {
    const k = byPart.get(`${p.part_number}|${p.color_id}`);
    return {
      ...p,
      bl_part_number: k?.bl_part_number || p.bl_part_number,
      image_url: k?.image_local || k?.image_url || null,
    };
  });
  setImmediate(() => {
    k.jobQueue
      .enqueue(
        'images',
        { set_number: figNumber, only_images: true },
        { key: `images:${withVersion(figNumber)}:nur`, maxAttempts: 3 },
      )
      .catch(logAndContinue('figs:download-set-images'));
  });
  return { parts, source: catalogRows.length ? 'enriched' : 'csv_cache' };
}
