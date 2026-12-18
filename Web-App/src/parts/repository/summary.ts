import {
  storages,
  setQuantityJoin,
  quantityFrom,
  quantityJoin,
  subsetFrom,
  partsTable,
} from '../../inventory/readPort';
import type { DbInterface } from '../../../db/database';
import { blJoin, blNumberSql, partViewJoin, PART } from '../../catalog/readPort';
import { LOCKS } from '../../infra/lockNamespaces';

/** State of an account's raw data and whether catalog changes are pending (migration 0079). */
export async function rawState(db: DbInterface, userId: number): Promise<{ v: number; openCatalog: boolean }> {
  const r = await db.get<{ v: number | null; catalog_pending: boolean }>(
    `SELECT (SELECT v FROM parts_version_user WHERE user_id = $1) AS v,
            EXISTS (SELECT 1 FROM parts_catalog_pending) AS catalog_pending`,
    [userId],
  );
  return { v: Number(r?.v) || 0, openCatalog: !!r?.catalog_pending };
}

/** Columns of a summary row besides its key (user_id, part_key, color_id). */
const COLUMNS = [
  'part_number',
  'bl_part_number',
  'part_name',
  'color_name',
  'color_hex',
  'category_name',
  'image_url',
  'image_local',
  'is_spare',
  'total_quantity',
  'in_sets',
  'storage',
] as const;

/** The same query for the full rebuild and for the follow-up, so the two can't drift apart. */
function summarySelect(groupsOnly: boolean): string {
  return `
      SELECT p.user_id,
             -- Grouped by the BrickLink number, wherever one differs.
             ${blNumberSql('p.part_number')} AS part_key,
             p.color_id,
             MIN(p.part_number) AS part_number, MIN(${blNumberSql('p.part_number')}) AS bl_part_number,
             MIN(${PART.name}) AS part_name, MIN(${PART.colorName}) AS color_name,
             MIN(${PART.colorHex}) AS color_hex, MIN(${PART.category}) AS category_name,
             MIN(${PART.image}) AS image_url, MIN(${PART.imageFile}) AS image_local,
             -- Spare is a property of the set list; the same part can be spare in
             -- one set and required in the next.
             bool_or(COALESCE(tm_k.is_spare, false)) AS is_spare,
             SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)}) AS total_quantity,
             STRING_AGG(DISTINCT p.set_number, ',') AS in_sets,
             -- All storage locations of the group: the same part sits in different bins from several sets.
             NULLIF(STRING_AGG(DISTINCT lo.name, ', '), '') AS storage
        FROM ${partsTable()} p
        ${setQuantityJoin('p', 'sm', '= $1')}
        ${quantityJoin('p', 'part', 'tm', '= $1')}
        ${blJoin('p.part_number', 'part', 'p.user_id')}
        LEFT JOIN ${storages()} lo ON lo.id = p.storage_id
        ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
       WHERE p.user_id = $1 AND COALESCE(p.source, 'set') <> 'manual'${
         groupsOnly
           ? `
         AND ${blNumberSql('p.part_number')} = ANY($2)`
           : ''
       }
       GROUP BY p.user_id, ${blNumberSql('p.part_number')}, p.color_id`;
}

/** Writes only what changed: a group that is gone is deleted, a changed one updated, an equal one
 * left alone. A rebuild after one new set touches a few hundred rows instead of the whole account,
 * so the table keeps few dead rows and autovacuum's statistics stay true (migration 0197). */
function summaryMerge(groupsOnly: boolean): string {
  const cols = COLUMNS.join(', ');
  return `
      WITH fresh AS MATERIALIZED (${summarySelect(groupsOnly)}),
      gone AS (
        DELETE FROM parts_summary s
         WHERE s.user_id = $1${groupsOnly ? ' AND s.part_key = ANY($2)' : ''}
           AND NOT EXISTS (SELECT 1 FROM fresh f WHERE f.part_key = s.part_key AND f.color_id = s.color_id))
      INSERT INTO parts_summary (user_id, part_key, color_id, ${cols})
      SELECT user_id, part_key, color_id, ${cols} FROM fresh
      ON CONFLICT (user_id, part_key, color_id) DO UPDATE
         SET ${COLUMNS.map(c => `${c} = EXCLUDED.${c}`).join(', ')}
       WHERE (${COLUMNS.map(c => `parts_summary.${c}`).join(', ')})
             IS DISTINCT FROM (${COLUMNS.map(c => `EXCLUDED.${c}`).join(', ')})`;
}

export async function lockAccount(tx: DbInterface, userId: number): Promise<boolean> {
  return !!(
    await tx.get<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1, $2) AS ok', [LOCKS.PARTS_SUMMARY, userId])
  )?.ok;
}

/** Same lock, but waiting: an in-progress rebuild gets waited out. */
export async function waitForAccount(tx: DbInterface, userId: number): Promise<void> {
  await tx.run('SELECT pg_advisory_xact_lock($1, $2)', [LOCKS.PARTS_SUMMARY, userId]);
}

export async function rebuildAll(tx: DbInterface, userId: number, state: number): Promise<void> {
  await tx.run(summaryMerge(false), [userId]);
  await tx.run(
    `
      INSERT INTO parts_summary_state (user_id, built_version, built_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (user_id) DO UPDATE SET built_version = $2, built_at = NOW()`,
    [userId, state],
  );
}

export async function rebuildGroups(tx: DbInterface, userId: number, groups: string[]): Promise<void> {
  await tx.run(summaryMerge(true), [userId, groups]);
}

/** The account's raw state, the state its summary was built from, and whether catalog changes wait. */
export async function summaryState(
  db: DbInterface,
  userId: number,
): Promise<{ v: number; openCatalog: boolean; built: number | null }> {
  const r = await db.get<{ v: number | null; catalog_pending: boolean; built_version: number | null }>(
    `SELECT (SELECT v FROM parts_version_user WHERE user_id = $1) AS v,
            EXISTS (SELECT 1 FROM parts_catalog_pending) AS catalog_pending,
            (SELECT built_version FROM parts_summary_state WHERE user_id = $1) AS built_version`,
    [userId],
  );
  return {
    v: Number(r?.v) || 0,
    openCatalog: !!r?.catalog_pending,
    built: r?.built_version == null ? null : Number(r.built_version),
  };
}

export async function lockCatalogFollowUp(tx: DbInterface): Promise<boolean> {
  return !!(await tx.get<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1, 0) AS ok', [LOCKS.PARTS_CATALOG]))?.ok;
}

/** What arrives after stays for the next run. */
export async function pendingNumbers(tx: DbInterface): Promise<string[]> {
  return [
    ...new Set(
      (await tx.all<{ number: string }>('DELETE FROM parts_catalog_pending RETURNING number')).map(r => r.number),
    ),
  ];
}

/** Discard all states: every account rebuilds on its next read. */
export async function discardAllStates(tx: DbInterface): Promise<number> {
  return (await tx.run('DELETE FROM parts_summary_state')).changes ?? 0;
}

/** Before and after: a new mapping moves a part into another group. */
export function affectedGroups(tx: DbInterface, numbers: string[]) {
  return tx.all<{ user_id: number; part_key: string }>(
    `
      SELECT DISTINCT p.user_id, ${blNumberSql('p.part_number')} AS part_key
        FROM ${partsTable()} p
        ${blJoin('p.part_number', 'part', 'p.user_id')}
        JOIN parts_summary_state st ON st.user_id = p.user_id
       WHERE COALESCE(p.source, 'set') <> 'manual'
         AND (p.part_number = ANY($1) OR ${blNumberSql('p.part_number')} = ANY($1))
      UNION
      SELECT user_id, part_key FROM parts_summary WHERE part_key = ANY($1) OR part_number = ANY($1)`,
    [numbers],
  );
}
