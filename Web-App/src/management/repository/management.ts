import type { DbInterface } from '../../../db/database';
import { LIKE_ESCAPE, likeLiteral } from '../../../db/likeSearch';
// Table names, not column subqueries: the system web role may read only some columns of these (0119).
import {
  quantityScalar,
  setHoldings,
  setAcquisitions,
  setsTable,
  partsTable,
  minifigsTable,
} from '../../inventory/readPort';
import { setImages, rebrickableSets, minifigImages, CATALOG_COUNTS } from '../../catalog/readPort';
import { setPriceCache, setPriceHistory } from '../../finances/readPort';
import { imageMisses, imageDemand } from '../../images/readPort';
import { sharedInstructions } from '../../instructions/readPort';
import { jobRows } from '../../jobQueue/readPort';
import { logLines } from '../../infra/readPort';
import type { Columns } from '../../../db/rows';

/** The administration owns no table: it counts and samples through the owners' read ports, in the
 * system frame (context.ts), because its figures span all accounts. */

type ImageRow = { image_url: string | null; image_local: string | null };
export type AccountImageRow = { account_count: number } & ImageRow;
type ImageMissRow = { checked_at: Date; reason: string | null };
type CacheKeyRow = { cache_key: string };

/** COUNT as a number: ::int, because bigint would arrive as text. */
async function count(db: DbInterface, sql: string): Promise<number> {
  return (await db.get<{ c: number }>(sql))?.c ?? 0;
}

export function pricesInCache(db: DbInterface): Promise<number> {
  return count(db, `SELECT COUNT(*)::int AS c FROM ${setPriceCache()} p`);
}

export function stalePrices(db: DbInterface): Promise<number> {
  return count(
    db,
    `SELECT COUNT(*)::int AS c FROM ${setPriceCache()} p WHERE fetched_at <= NOW() - INTERVAL '24 hours'`,
  );
}

/** Only the number of accounts (function from 0119): which one holds a set is none of the admin's business either. */
export async function accountImageRows(db: DbInterface, sn: string): Promise<AccountImageRow> {
  const row = await db.get<AccountImageRow>(
    `SELECT n.count AS account_count, CASE WHEN n.count > 0 THEN c.image_local END AS image_local,
            CASE WHEN n.count > 0 THEN c.image_url END AS image_url
       FROM (SELECT accounts_with_set($1) AS count) n LEFT JOIN ${setImages()} c ON c.set_number = $1`,
    [sn],
  );
  return row ?? { account_count: 0, image_local: null, image_url: null };
}

export function catalogImage(db: DbInterface, sn: string): Promise<ImageRow | undefined> {
  return db.get<Columns<'set_catalog', 'image_url' | 'image_local'>>(
    `SELECT image_url, image_local FROM ${setImages()} c WHERE set_number = $1`,
    [sn],
  );
}

export function setImageMiss(db: DbInterface, sn: string): Promise<ImageMissRow | undefined> {
  return db.get<Columns<'image_misses', 'checked_at' | 'reason'>>(
    `SELECT checked_at, reason FROM ${imageMisses()} m WHERE cache_key = $1`,
    ['set:' + sn],
  );
}

/** @param file the file name without extension, as the image storage forms it */
export function thumbnailImageMiss(db: DbInterface, file: string): Promise<ImageMissRow | undefined> {
  return db.get<Columns<'image_misses', 'checked_at' | 'reason'>>(
    `SELECT checked_at, reason FROM ${imageMisses()} m WHERE cache_key LIKE $1${LIKE_ESCAPE}`,
    ['thumb:%' + likeLiteral(file + '_thumb.jpg')],
  );
}

export function setImageMisses(db: DbInterface): Promise<CacheKeyRow[]> {
  return db.all<Columns<'image_misses', 'cache_key'>>(
    `SELECT cache_key FROM ${imageMisses()} m WHERE cache_key LIKE 'set:%'`,
  );
}

export function thumbnailImageMisses(db: DbInterface): Promise<CacheKeyRow[]> {
  return db.all<Columns<'image_misses', 'cache_key'>>(
    `SELECT cache_key FROM ${imageMisses()} m WHERE cache_key LIKE 'thumb:%'`,
  );
}

/** A 404 from the CDN stays recorded: a new attempt changes nothing about it. */
export function setImageMissesWithout404(db: DbInterface): Promise<CacheKeyRow[]> {
  return db.all<Columns<'image_misses', 'cache_key'>>(
    `SELECT cache_key FROM ${imageMisses()} m
            WHERE cache_key LIKE 'set:%'
              AND (reason IS NULL OR reason NOT LIKE '%404%')`,
  );
}

export function catalogImageCandidates(db: DbInterface): Promise<{ set_num: string; set_img_url: string }[]> {
  return db.all<{ set_num: string; set_img_url: string }>(
    `SELECT rb.set_num, rb.set_img_url FROM ${rebrickableSets()} rb
        WHERE rb.set_img_url IS NOT NULL AND rb.set_img_url <> ''
          AND NOT EXISTS (SELECT 1 FROM ${imageMisses()} m
                           WHERE m.cache_key = 'set:' || rb.set_num)`,
  );
}

export function openImageJobs(db: DbInterface): Promise<{ n: number } | undefined> {
  return db.get<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${imageDemand()} w`);
}

export function catalogImagesOpen(db: DbInterface): Promise<number> {
  return count(db, `SELECT COUNT(*)::int AS c FROM ${imageDemand()} w`);
}

export function setsWithoutInstructions(db: DbInterface): Promise<{ set_number: string }[]> {
  return db.all<{ set_number: string }>(`
      SELECT DISTINCT s.set_number
      FROM ${setsTable()} s
      WHERE NOT EXISTS (
        SELECT 1 FROM ${sharedInstructions()} si WHERE si.set_number = s.set_number
      )
      ORDER BY s.set_number
    `);
}

export function logSince(
  db: DbInterface,
  minutes: number,
): Promise<{ id: number; level: string; message: string; logged_at: Date }[]> {
  return db.all<{ id: number; level: string; message: string; logged_at: Date }>(
    // bigint would come as text; the contract (and the log window) names a number.
    `SELECT id::float8 AS id, level, message, logged_at
       FROM ${logLines()} l
       WHERE logged_at >= NOW() - ($1 || ' minutes')::INTERVAL
       ORDER BY logged_at ASC
       LIMIT 5000`,
    [minutes],
  );
}

/** Only kind 'part': the metric compares looked-up parts with the number of parts. */
export function mappedParts(db: DbInterface): Promise<number> {
  return count(db, CATALOG_COUNTS.mappedParts);
}

export function bricklinkParts(db: DbInterface): Promise<number> {
  return count(db, `SELECT COUNT(DISTINCT part_number)::int AS c FROM ${partsTable()} p WHERE source!='manual'`);
}

export function rbParts(db: DbInterface): Promise<number> {
  return count(db, CATALOG_COUNTS.rebrickableParts);
}

export function rbInventoryParts(db: DbInterface): Promise<number> {
  return count(db, CATALOG_COUNTS.rebrickableInventoryParts);
}

export function partImagesOpen(db: DbInterface): Promise<number> {
  return count(
    db,
    `SELECT COUNT(*)::int AS c FROM set_parts_catalog WHERE image_url IS NOT NULL AND image_local IS NULL`,
  );
}

export function partImagesDone(db: DbInterface): Promise<number> {
  return count(db, `SELECT COUNT(*)::int AS c FROM set_parts_catalog WHERE image_local IS NOT NULL`);
}

export function setMinifigImagesOpen(db: DbInterface): Promise<number> {
  return count(
    db,
    `SELECT COUNT(*)::int AS c FROM set_minifigs_catalog WHERE image_url IS NOT NULL AND image_local IS NULL`,
  );
}

/** The EXISTS keeps the set at what the background run really fetches,
 * otherwise the open number would not match the progress. */
export function holdingMinifigImagesOpen(db: DbInterface): Promise<number> {
  return count(
    db,
    `SELECT COUNT(*)::int AS c FROM ${minifigImages()} mc
             WHERE mc.image_url IS NOT NULL AND mc.image_local IS NULL
               AND EXISTS (SELECT 1 FROM ${minifigsTable()} m WHERE m.fig_number = mc.fig_number)`,
  );
}

/** The quantity from the acquisitions — the same sum the valuation sees. */
export function sampleSet(db: DbInterface, uid: number, setNumber: string) {
  return db.get<{ set_number: string; quantity: number }>(
    `SELECT s.set_number, ${quantityScalar('s')} AS quantity
              FROM ${setHoldings()} s WHERE s.user_id=$1 AND s.set_number=$2`,
    [uid, setNumber],
  );
}

export function sampleAcquisitions(
  db: DbInterface,
  uid: number,
  setNumber: string,
): Promise<{ quantity: number; condition: string; purchase_price: number | null; created_at: Date }[]> {
  return db.all<Columns<'set_acquisitions', 'quantity' | 'condition' | 'purchase_price' | 'created_at'>>(
    `SELECT quantity, condition, purchase_price, created_at FROM ${setAcquisitions()} a WHERE user_id=$1 AND set_number=$2 ORDER BY created_at`,
    [uid, setNumber],
  );
}

export function samplePriceCache(db: DbInterface, setNumber: string) {
  return db.all<Record<string, unknown>>(
    `SELECT condition, currency_code, avg_price, qty_avg_price, min_price, max_price, fetched_at,
                   EXTRACT(EPOCH FROM (NOW() - fetched_at))/3600 AS age_hours
              FROM ${setPriceCache()} p WHERE set_number=$1 ORDER BY condition, currency_code`,
    [setNumber],
  );
}

export function samplePriceHistory(db: DbInterface, setNumber: string) {
  return db.all<Record<string, unknown>>(
    `SELECT condition, avg_price, qty_avg_price, recorded_at FROM ${setPriceHistory()} h
             WHERE set_number=$1 ORDER BY recorded_at DESC LIMIT 5`,
    [setNumber],
  );
}

export function lastRunOfType(db: DbInterface) {
  return db.get<{
    status: string;
    due_at: Date;
    /** jsonb as the job writes it (Progress in src/jobQueue). */
    progress: { done?: number; total?: number; text?: string | null } | null;
  }>(`SELECT status, due_at, progress FROM ${jobRows()} j
      WHERE type = 'prices' AND status IN ('pending', 'running') ORDER BY status = 'running' DESC, due_at LIMIT 1`);
}

/** For a transaction that streams to a client: waiting on a slow download between two cursor fetches is not
 * a hanging transaction, so its idle limit (60 s for every connection) is raised for this one only. */
export async function allowSlowReader(tx: DbInterface): Promise<void> {
  await tx.run("SET LOCAL idle_in_transaction_session_timeout = '10min'");
}
