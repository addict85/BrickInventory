import type { DbInterface } from '../../../db/database';
import type { InventoryReadContract } from '../readContract';
import { partViewJoin, minifigViewJoin, PART, MINIFIG, rbColorsTable, rbSetsTable } from '../../catalog/readPort';

/** An entry holds the deleted rows of all tables of an inventory item as
 * JSON; restoring writes them back column by column. */
export type PaperKind = 'set' | 'teil' | 'figur';

/** The first table is the master row. */
const TABLES: Record<PaperKind, { table: string; where: string }[]> = {
  set: [
    { table: 'sets', where: 'user_id = $1 AND set_number = $2' },
    { table: 'parts', where: 'user_id = $1 AND set_number = $2' },
    { table: 'minifigs', where: 'user_id = $1 AND set_number = $2' },
    { table: 'set_acquisitions', where: 'user_id = $1 AND set_number = $2' },
    { table: 'set_missing_parts', where: 'user_id = $1 AND set_number = $2' },
  ],
  teil: [
    { table: 'parts', where: "user_id = $1 AND part_number = $2 AND color_id = $3 AND source = 'manual'" },
    { table: 'part_acquisitions', where: 'user_id = $1 AND part_number = $2 AND color_id = $3' },
  ],
  // German on purpose: stored trash kinds, read by the released app
  figur: [
    { table: 'minifigs', where: "user_id = $1 AND fig_number = $2 AND source = 'manual'" },
    { table: 'minifig_acquisitions', where: 'user_id = $1 AND fig_number = $2' },
  ],
};

export const kindTables = (kind: PaperKind): string[] => TABLES[kind].map(t => t.table);

export async function inventoryRows(
  tx: DbInterface,
  kind: PaperKind,
  values: unknown[],
): Promise<Record<string, unknown[]>> {
  const rows: Record<string, unknown[]> = {};
  for (const { table, where } of TABLES[kind]) {
    const r = await tx.get<{ z: unknown[] }>(
      `SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS z FROM ${table} t WHERE ${where}`,
      values,
    );
    rows[table] = r?.z ?? [];
  }
  return rows;
}

const LABEL: Record<PaperKind, string> = {
  set: `SELECT name AS b FROM ${rbSetsTable()} rb_sets WHERE set_num = $1 AND $2::int IS NOT NULL`,
  // Without the colour: it is stored in English, the list translates it from color_id.
  teil: `SELECT ${PART.name} AS b
            FROM (SELECT $1::text AS num, $2::int AS account, $3::int AS color) x
            ${partViewJoin('x.account', 'x.num', 'x.color')}`,
  // German on purpose: stored trash kinds, read by the released app
  figur: `SELECT ${MINIFIG.name} AS b
            FROM (SELECT $1::text AS num, $2::int AS account) x
            ${minifigViewJoin('x.account', 'x.num')}`,
};

/** So that the list stays readable even without a catalog row. */
export async function label(
  tx: DbInterface,
  kind: PaperKind,
  userId: number,
  number: string,
  colorId: number | null,
): Promise<string | null> {
  const r = await tx.get<{ b: string | null }>(
    LABEL[kind],
    kind === 'teil' ? [number, userId, colorId] : [number, userId],
  );
  return r?.b || null;
}

export async function createEntry(
  tx: DbInterface,
  userId: number,
  kind: PaperKind,
  number: string,
  colorId: number | null,
  name: string | null,
  rows: Record<string, unknown[]>,
): Promise<number | null> {
  const r = await tx.get<{ id: number }>(
    `INSERT INTO trash (user_id, type, number, color_id, label, rows)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id`,
    [userId, kind, number, colorId, name, JSON.stringify(rows)],
  );
  return r?.id ?? null;
}

/** As the table delivers them; the table checks `type` via CHECK. */
interface TrashRow {
  id: number;
  user_id: number;
  type: PaperKind;
  number: string;
  color_id: number | null;
  label: string | null;
  color_name: string;
  rows: Record<string, { quantity?: unknown }[]> | null;
  deleted_at: string;
  purge_at: string;
}

export function entries(db: DbInterface, uids: number[], retentionDays: number) {
  return db.all<TrashRow>(
    // Older part labels end in " · <English colour>"; cut it off so the colour shows once, translated.
    `SELECT t.id, t.user_id, t.type, t.number, t.color_id, COALESCE(c.name, '') AS color_name, t.rows, t.deleted_at,
            CASE WHEN t.type = 'teil' AND c.name IS NOT NULL AND right(t.label, length(c.name) + 3) = ' · ' || c.name
                 THEN left(t.label, -(length(c.name) + 3)) ELSE t.label END AS label,
            t.deleted_at + make_interval(days => $2) AS purge_at
       FROM trash t LEFT JOIN ${rbColorsTable()} c ON c.id = t.color_id
      WHERE t.user_id = ANY($1)
      ORDER BY t.deleted_at DESC, t.id DESC LIMIT 500`,
    [uids, retentionDays],
  );
}

export function lockTrashEntry(tx: DbInterface, id: number, uids: number[]) {
  return tx.get<{
    type: string;
    rows: Record<string, Record<string, unknown>[]> | null;
    number: string;
    user_id: number;
  }>('SELECT * FROM trash WHERE id = $1 AND user_id = ANY($2) FOR UPDATE', [id, uids]);
}

/** Tables from TABELLEN, only columns that still exist and are not computed (a deleted one drops out). */
export async function writeBack(
  tx: DbInterface,
  kind: PaperKind,
  rows: Record<string, Record<string, unknown>[] | undefined>,
): Promise<void> {
  for (const { table } of TABLES[kind]) {
    const list = rows[table] ?? [];
    const first = list[0];
    if (!first) continue;
    const columns = (
      await tx.all<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1
          AND is_generated = 'NEVER'`,
        [table],
      )
    )
      .map(s => s.column_name)
      .filter(s => s in first);
    const names = columns.map(s => `"${s}"`).join(', ');
    await tx.run(
      `INSERT INTO ${table} (${names})
       SELECT ${names} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`,
      [JSON.stringify(list)],
    );
  }
}

export async function hasSetRow(
  tx: DbInterface,
  l: InventoryReadContract,
  userId: number,
  number: string,
): Promise<boolean> {
  return !!(await tx.get<{ found: number }>(`SELECT 1 AS found FROM ${l.setHoldings('= $1')} s WHERE set_number = $2`, [
    userId,
    number,
  ]));
}

export async function removeTrashEntry(tx: DbInterface, id: number): Promise<void> {
  await tx.run('DELETE FROM trash WHERE id = $1', [id]);
}

export async function removeEntryOfAccount(db: DbInterface, id: number, uids: number[]): Promise<number> {
  return (await db.run('DELETE FROM trash WHERE id = $1 AND user_id = ANY($2)', [id, uids])).changes ?? 0;
}

export async function removeAll(db: DbInterface, uids: number[]): Promise<number> {
  return (await db.run('DELETE FROM trash WHERE user_id = ANY($1)', [uids])).changes ?? 0;
}

export async function removeOlder(db: DbInterface, days: number): Promise<number> {
  return (await db.run('DELETE FROM trash WHERE deleted_at < NOW() - make_interval(days => $1)', [days])).changes ?? 0;
}

/** The rows of `table` per key as JSON, the shape inventoryRows() gives one item. */
const rowsPer = (table: string, key: string, where: string) =>
  `SELECT ${key}, jsonb_agg(to_jsonb(t)) AS z FROM ${table} t WHERE t.user_id = $1${where} GROUP BY ${key}`;

/** All entries of one kind in one INSERT; same rows and label as putInTrash() per item. */
const TRASH_ALL: Record<PaperKind, string> = {
  set: `
    WITH own AS (${rowsPer('sets', 'set_number', '')}),
         p AS (${rowsPer('parts', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         m AS (${rowsPer('minifigs', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         a AS (${rowsPer('set_acquisitions', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         f AS (${rowsPer('set_missing_parts', 'set_number', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows)
    SELECT $1::int, $2::text, own.set_number, NULL, NULLIF(rb_sets.name, ''),
           jsonb_build_object('sets', own.z, 'parts', COALESCE(p.z, '[]'), 'minifigs', COALESCE(m.z, '[]'),
                              'set_acquisitions', COALESCE(a.z, '[]'), 'set_missing_parts', COALESCE(f.z, '[]'))
      FROM own
      LEFT JOIN p USING (set_number) LEFT JOIN m USING (set_number) LEFT JOIN a USING (set_number)
      LEFT JOIN f USING (set_number)
      LEFT JOIN ${rbSetsTable()} rb_sets ON rb_sets.set_num = own.set_number
    RETURNING id`,
  teil: `
    WITH own AS (${rowsPer('parts', 'part_number, color_id', " AND t.source = 'manual'")}),
         a AS (${rowsPer('part_acquisitions', 'part_number, color_id', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows)
    SELECT $1::int, $2::text, own.part_number, own.color_id, NULLIF(${PART.name}, ''),
           jsonb_build_object('parts', own.z, 'part_acquisitions', COALESCE(a.z, '[]'))
      FROM own
      LEFT JOIN a USING (part_number, color_id)
      ${partViewJoin('$1::int', 'own.part_number', 'own.color_id')}
    RETURNING id`,
  // German on purpose: stored trash kinds, read by the released app
  figur: `
    WITH own AS (${rowsPer('minifigs', 'fig_number', " AND t.source = 'manual'")}),
         a AS (${rowsPer('minifig_acquisitions', 'fig_number', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows)
    SELECT $1::int, $2::text, own.fig_number, NULL, NULLIF(${MINIFIG.name}, ''),
           jsonb_build_object('minifigs', own.z, 'minifig_acquisitions', COALESCE(a.z, '[]'))
      FROM own
      LEFT JOIN a USING (fig_number)
      ${minifigViewJoin('$1::int', 'own.fig_number')}
    RETURNING id`,
};

/** After the entries, the rows they hold; acquisitions before their master row. */
const DELETE_ALL: Record<PaperKind, string[]> = {
  set: [
    'DELETE FROM parts p USING sets s WHERE s.user_id = $1 AND p.user_id = $1 AND p.set_number = s.set_number',
    'DELETE FROM minifigs m USING sets s WHERE s.user_id = $1 AND m.user_id = $1 AND m.set_number = s.set_number',
    'DELETE FROM set_acquisitions a USING sets s WHERE s.user_id = $1 AND a.user_id = $1 AND a.set_number = s.set_number',
    'DELETE FROM sets WHERE user_id = $1',
  ],
  teil: [
    `DELETE FROM part_acquisitions a USING parts p
      WHERE p.user_id = $1 AND p.source = 'manual' AND a.user_id = $1
        AND a.part_number = p.part_number AND a.color_id = p.color_id`,
    "DELETE FROM parts WHERE user_id = $1 AND source = 'manual'",
  ],
  // German on purpose: stored trash kinds, read by the released app
  figur: [
    `DELETE FROM minifig_acquisitions a USING minifigs m
      WHERE m.user_id = $1 AND m.source = 'manual' AND a.user_id = $1 AND a.fig_number = m.fig_number`,
    "DELETE FROM minifigs WHERE user_id = $1 AND source = 'manual'",
  ],
};

/** Locks the account's master rows first: a single delete running beside this one would otherwise copy an
 * item into the trash a second time. Then per kind one INSERT of all entries and the DELETEs.
 * Sets go first: their content takes manual rows with their set number along, as deleting one set does.
 * @returns the new entry ids per kind */
export async function trashEverything(
  tx: DbInterface,
  uid: number,
): Promise<{ sets: number[]; parts: number[]; minifigs: number[] }> {
  await tx.get('SELECT count(*) AS n FROM (SELECT 1 FROM sets WHERE user_id = $1 FOR UPDATE) l', [uid]);
  await tx.get(
    "SELECT count(*) AS n FROM (SELECT 1 FROM parts WHERE user_id = $1 AND source = 'manual' FOR UPDATE) l",
    [uid],
  );
  await tx.get(
    "SELECT count(*) AS n FROM (SELECT 1 FROM minifigs WHERE user_id = $1 AND source = 'manual' FOR UPDATE) l",
    [uid],
  );
  const trashKind = async (kind: PaperKind) => {
    const ids = (await tx.all<{ id: number }>(TRASH_ALL[kind], [uid, kind])).map(r => r.id);
    for (const sql of DELETE_ALL[kind]) await tx.run(sql, [uid]);
    return ids;
  };
  const sets = await trashKind('set');
  const parts = await trashKind('teil');
  // German on purpose: stored trash kind, read by the released app
  const minifigs = await trashKind('figur');
  return { sets, parts, minifigs };
}
