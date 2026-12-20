import type { SetPartRow } from '../catalog';
import path from 'node:path';
import { type JobRun, textPart } from '../jobQueue';
import { PART_IMAGES_DIR, fileExists } from '../infra/appPaths';
import { type RbSetPart, firstBlNumber } from '../externalSources';
import { logAndContinue, reportError } from '../infra/error';
import { withVersion } from '../contract/setNumber';
import type { CatalogSyncContext } from './context';

/** The local file of a part image, if it was already downloaded. */
async function localPartImage(partNum: string, colorId: number, imageUrl: string | null): Promise<string | null> {
  if (!imageUrl) return null;
  try {
    const file = `${partNum}_${colorId}${path.extname(new URL(imageUrl).pathname) || '.png'}`;
    return (await fileExists(path.join(PART_IMAGES_DIR, file))) ? `/images/parts/${file}` : null;
  } catch (e) {
    reportError('parts-import:image-path', e);
    return null;
  }
}

/** Sorted by part and color: a fixed lock order against deadlocks. */
async function setPartRows(raw: RbSetPart[]): Promise<SetPartRow[]> {
  const rows: SetPartRow[] = [];
  for (const t of raw) {
    const p = t.part || ({} as RbSetPart['part']),
      color = t.color || ({} as RbSetPart['color']);
    if (!p.part_num) continue;
    const colorId = color.id || 0;
    const imageUrl = p.part_img_url || null;
    rows.push({
      partNumber: p.part_num,
      partName: p.name || '',
      category: p.part_cat_id ? String(p.part_cat_id) : null,
      colorId,
      colorName: color.name || 'Unknown',
      colorHex: color.rgb || null,
      imageUrl,
      imageLocal: await localPartImage(p.part_num, colorId, imageUrl),
      quantity: t.quantity || 1,
      isSpare: !!t.is_spare,
      blNumber: firstBlNumber(p.external_ids),
    });
  }
  return rows.sort((a, b) =>
    a.partNumber < b.partNumber ? -1 : a.partNumber > b.partNumber ? 1 : a.colorId - b.colorId,
  );
}

/** A set's parts from Rebrickable, sorted by part and color; null without parts. */
export async function loadSetParts(
  k: CatalogSyncContext,
  setNumber: string,
): Promise<{ n: string; rows: SetPartRow[] } | null> {
  const n = withVersion(setNumber);
  const raw: RbSetPart[] | null = await k.catalog.allSetParts(n);
  if (!raw?.length) return null;
  const rows = await setPartRows(raw);
  return rows.length ? { n, rows } : null;
}

/** In the caller's transaction (t.katalog), next to the entry in the inventory. */
export async function rememberSetParts(k: CatalogSyncContext, n: string, rows: SetPartRow[]) {
  await k.catalogPieces.rememberSetPartRows(n, rows, k.db);
  await k.bricklink.rememberBlNumbers(
    'part',
    rows.map(row => ({ rbId: row.partNumber, blId: row.blNumber ?? '' })),
    k.db,
  );
}

/** If an image is missing, the image job loads it later. */
export async function enqueueSetPartImages(k: CatalogSyncContext, n: string, rows: SetPartRow[]) {
  if (rows.some(row => row.imageUrl && !row.imageLocal))
    await k.jobQueue.enqueue('images', { set_number: n }, { key: `images:${n}`, maxAttempts: 3 });
}

/** Marks the CSV job's progress while it reloads BrickLink numbers: the monitor shows that as its own tile. */
export const BL_IDS_STAGE = 'bl_ids';

/** An empty bl_id means "looked up" and does not trigger a second reload. Numbers Rebrickable
 * does not return are noted as looked up too (same number = no differing one), so they are not asked again. */
export async function reloadBlNumbers(k: CatalogSyncContext, run: JobRun = {}) {
  if (!(await k.externalSources.sources.getRbKey())) return;
  const missing = await k.setContent.partsWithoutBlMapping();
  if (!missing.length) return;

  const state = (n: number) =>
    run.progress?.({
      done: n,
      total: missing.length,
      stage: BL_IDS_STAGE,
      text: `${Math.min(n, missing.length)} / ${missing.length}`,
      parts: [textPart('part_mapped', { n: Math.min(n, missing.length), total: missing.length })],
    });
  await state(0);
  let done = 0;
  for await (const { asked, parts } of k.externalSources.sources.partsByNumbers(missing.map(r => r.part_number))) {
    const found = new Map(parts.map(p => [p.partNumber, p.blNumber || p.partNumber]));
    await k.bricklink
      .rememberBlNumbers(
        'part',
        asked.map(pn => ({ rbId: pn, blId: found.get(pn) ?? pn })),
      )
      .catch(logAndContinue('bl-numbers:remember'));
    done += asked.length;
    await state(done);
    if (run.signal?.aborted) break;
  }
}
