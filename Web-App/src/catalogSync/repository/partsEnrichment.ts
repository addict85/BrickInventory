import type { Database, DbInterface } from '../../../db/database';
import type { PoolClient } from 'pg';
import { LOCKS } from '../../infra/lockNamespaces';
import { tryKeyLock, releaseKeyLock } from '../../../db/txLock';
import {
  partColorCatalogTable,
  minifigsCatalogTable,
  setCatalogTable,
  rbInventoriesTable,
  blMappingTable,
  rbInventoryPartsTable,
} from '../../catalog/readPort';

export type InventoryPart = { part_num: string; color_id: number | null; quantity: number };

export function partsOfInventory(db: DbInterface, inventoryId: number) {
  return db.all<InventoryPart>(
    `SELECT ip.part_num, ip.color_id, ip.quantity
     FROM ${rbInventoryPartsTable()} ip
     WHERE ip.inventory_id = $1
       AND NOT ip.is_spare`,
    [inventoryId],
  );
}

export function setPartsCatalog(db: DbInterface, setNumber: string) {
  return db.all<{ part_number: string; color_id: number; image_url: string | null; image_local: string | null }>(
    `SELECT part_number, color_id, image_url, image_local
     FROM set_parts_catalog WHERE set_number = $1`,
    [setNumber],
  );
}

/** A row means "looked up", even with an empty bl_id — unless it only knows Brick Owl's number (no fetched_at). */
export function blMappings(db: DbInterface, partNumbers: string[]) {
  return db.all<{ rb_id: string; bl_id: string | null }>(
    `SELECT rb_id, bl_id FROM ${blMappingTable()} bl_mapping
     WHERE type = 'part' AND rb_id = ANY($1::text[]) AND (fetched_at IS NOT NULL OR bl_id IS NOT NULL)`,
    [partNumbers],
  );
}

export async function minifigsInSetCatalog(db: DbInterface, setNumber: string): Promise<number> {
  const r = await db.get<{ c: string }>('SELECT COUNT(*) AS c FROM set_minifigs_catalog WHERE set_number = $1', [
    setNumber,
  ]);
  return parseInt(r?.c ?? '0', 10) || 0;
}

export type ImageRequest = { id: string; color_id: number; image_url: string; kind: 'part' | 'fig' };

export async function imagesWithoutFile(db: DbInterface, setNumber: string): Promise<ImageRequest[]> {
  const [parts, minifigs] = await Promise.all([
    db.all<ImageRequest>(
      `SELECT part_number AS id, color_id, image_url, 'part' AS kind FROM set_parts_catalog
       WHERE set_number = $1 AND image_url IS NOT NULL AND image_local IS NULL`,
      [setNumber],
    ),
    db.all<ImageRequest>(
      `SELECT fig_number AS id, 0 AS color_id, image_url, 'fig' AS kind FROM set_minifigs_catalog
       WHERE set_number = $1 AND image_url IS NOT NULL AND image_local IS NULL`,
      [setNumber],
    ),
  ]);
  return [...parts, ...minifigs];
}

export function minifigsForSet(db: DbInterface, setNumber: string) {
  return db.all<{ fig_number: string; quantity: number }>(
    'SELECT fig_number, quantity FROM set_minifigs_catalog WHERE set_number = $1',
    [setNumber],
  );
}

/** The parts of the newest inventory of every given number (sets or minifigs), in one query. */
export function partsOfNewestInventories(db: DbInterface, setNumbers: string[]) {
  return db.all<InventoryPart & { set_num: string }>(
    `SELECT i.set_num, ip.part_num, ip.color_id, ip.quantity
     FROM (SELECT DISTINCT ON (set_num) set_num, id FROM ${rbInventoriesTable()} rb_inventories
            WHERE set_num = ANY($1::text[])
            ORDER BY set_num, version DESC) i
     JOIN ${rbInventoryPartsTable()} ip ON ip.inventory_id = i.id
     WHERE NOT ip.is_spare`,
    [setNumbers],
  );
}

export function localImagesWithAddress(db: DbInterface) {
  return db.all<{ image_local: string; image_url: string | null }>(
    `SELECT image_local, MAX(image_url) AS image_url FROM (
       SELECT image_local, image_url FROM set_parts_catalog    WHERE image_local IS NOT NULL
       UNION ALL
       SELECT image_local, image_url FROM set_minifigs_catalog WHERE image_local IS NOT NULL
       UNION ALL
       SELECT image_local, image_url FROM ${partColorCatalogTable()} part_color_catalog   WHERE image_local IS NOT NULL
       UNION ALL
       SELECT image_local, image_url FROM ${minifigsCatalogTable()} minifigs_catalog     WHERE image_local IS NOT NULL
       UNION ALL
       SELECT image_local, image_url FROM ${setCatalogTable()} set_catalog          WHERE image_local IS NOT NULL
     ) t
     GROUP BY image_local`,
  );
}

/** Locking and releasing must run on the same session; via the pool
 * they would end up on different ones. */
export function lockConnection(db: Database): Promise<PoolClient> {
  return db.pool.connect();
}

export async function tryImageLock(c: PoolClient, setNumber: string): Promise<boolean> {
  return tryKeyLock(c, LOCKS.IMAGE_DOWNLOAD, setNumber);
}

export async function releaseImageLock(c: PoolClient, setNumber: string): Promise<void> {
  await releaseKeyLock(c, LOCKS.IMAGE_DOWNLOAD, setNumber);
}

export async function tryFollowUpLock(c: PoolClient): Promise<boolean> {
  const { rows } = await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, 0) AS ok', [LOCKS.IMAGES_FOLLOW_UP]);
  return !!rows[0]?.ok;
}

export async function releaseFollowUpLock(c: PoolClient): Promise<void> {
  await c.query('SELECT pg_advisory_unlock($1, 0)', [LOCKS.IMAGES_FOLLOW_UP]);
}
