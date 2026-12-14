import type { DbInterface } from '../../../db/database';
import type { Columns } from '../../../db/rows';
import type { CatalogSyncReadContract } from '../readContract';
import { rbSetsTable, minifigsCatalogTable, partColorCatalogTable, setCatalogTable } from '../../catalog/readPort';
import { imageMissesTable } from '../../images/readPort';

export async function setsWithMissingCatalogImages(db: DbInterface): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>(
    `SELECT DISTINCT set_number FROM set_parts_catalog
     WHERE image_url IS NOT NULL AND image_local IS NULL
     UNION
     SELECT DISTINCT set_number FROM set_minifigs_catalog
     WHERE image_url IS NOT NULL AND image_local IS NULL`,
  );
  return rows.map(r => r.set_number);
}

/** The shared catalog only lists verified addresses: the file applies to all accounts. */
export async function manualPartsWithoutImage(
  db: DbInterface,
  l: CatalogSyncReadContract,
): Promise<{ part_number: string; color_id: number; image_url: string }[]> {
  return db.all<{ part_number: string; color_id: number; image_url: string }>(
    `SELECT DISTINCT pcc.part_number, pcc.color_id, pcc.image_url
       FROM ${partColorCatalogTable()} pcc
       JOIN ${l.partHoldings()} p ON p.part_number = pcc.part_number
                   AND p.color_id    = pcc.color_id
                   AND p.source      = 'manual'
      WHERE pcc.image_url IS NOT NULL AND pcc.image_local IS NULL`,
  );
}

export async function minifigsWithoutImage(
  db: DbInterface,
  l: CatalogSyncReadContract,
): Promise<{ fig_number: string; image_url: string }[]> {
  return db.all<{ fig_number: string; image_url: string }>(
    `SELECT mc.fig_number, mc.image_url FROM ${minifigsCatalogTable()} mc
      WHERE mc.image_url IS NOT NULL AND mc.image_local IS NULL
        AND EXISTS (SELECT 1 FROM ${l.figHoldings()} m WHERE m.fig_number = mc.fig_number)
      ORDER BY mc.fig_number`,
  );
}

/** Since 0105 set_catalog lists every set of the Rebrickable catalog: only what an account
 * holds, wishes for or watches is loaded. A recorded 404 rests for a week, otherwise
 * the same imageless sets would occupy the first places on every start. */
export async function setImagesWithoutFile(
  db: DbInterface,
  l: CatalogSyncReadContract,
  limit = 500,
): Promise<{ set_number: string; image_url: string }[]> {
  return db.all<{ set_number: string; image_url: string }>(
    `SELECT c.set_number, c.image_url FROM ${setCatalogTable()} c
      WHERE c.image_local IS NULL AND c.image_url IS NOT NULL
        AND ${l.setCounts('c.set_number')}
        AND NOT EXISTS (SELECT 1 FROM ${imageMissesTable()} m WHERE m.cache_key = 'set:' || c.set_number
                          AND m.checked_at > NOW() - INTERVAL '7 days')
      ORDER BY c.set_number LIMIT $1`,
    [limit],
  );
}

export async function localCatalogImages(db: DbInterface): Promise<string[]> {
  const rows = await db.all<{ image_local: string }>(
    `SELECT image_local FROM ${setCatalogTable()} set_catalog WHERE image_local IS NOT NULL
     UNION ALL SELECT image_local FROM ${partColorCatalogTable()} part_color_catalog WHERE image_local IS NOT NULL
     UNION ALL SELECT image_local FROM ${minifigsCatalogTable()} minifigs_catalog WHERE image_local IS NOT NULL`,
  );
  return rows.map(r => r.image_local).filter(Boolean);
}

export interface ImageStatus {
  image_local: string | null;
  image_url: string | null;
}

export async function partImages(
  db: DbInterface,
  parts: string[],
): Promise<(ImageStatus & { part_number: string; color_id: number })[]> {
  return db.all<Columns<'part_color_catalog', 'part_number' | 'color_id' | 'image_local' | 'image_url'>>(
    `SELECT part_number, color_id, image_local, image_url
       FROM ${partColorCatalogTable()} part_color_catalog WHERE part_number = ANY($1)`,
    [parts],
  );
}

export async function minifigImages(
  db: DbInterface,
  minifigs: string[],
): Promise<(ImageStatus & { fig_number: string })[]> {
  return db.all<Columns<'minifigs_catalog', 'fig_number' | 'image_local' | 'image_url'>>(
    `SELECT fig_number, image_local, image_url
       FROM ${minifigsCatalogTable()} minifigs_catalog WHERE fig_number = ANY($1)`,
    [minifigs],
  );
}

/** Part and figure images of the sets that are not yet stored locally. */
export function missingCatalogImages(db: DbInterface, setNumbers: string[]) {
  return db.get<{ c: string | number }>(
    `SELECT (SELECT COUNT(*) FROM (SELECT DISTINCT part_number, color_id FROM set_parts_catalog
                WHERE set_number = ANY($1) AND image_url IS NOT NULL AND image_local IS NULL) p)
            + (SELECT COUNT(*) FROM (SELECT DISTINCT fig_number FROM set_minifigs_catalog
                WHERE set_number = ANY($1) AND image_url IS NOT NULL AND image_local IS NULL) f) AS c`,
    [setNumbers],
  );
}

/** The names of the sets from the Rebrickable catalog. */
export function setNames(db: DbInterface, numbers: string[]) {
  return db.all<{ set_num: string; name: string | null }>(
    `SELECT set_num, name FROM ${rbSetsTable()} rb_sets WHERE set_num = ANY($1)`,
    [numbers],
  );
}
