import type { DbInterface } from '../../../db/database';
import type { InventoryReadContract } from '../readContract';
import { afterKey, type KeyColumn, type KeyValue } from '../../infra/keyset';
import { partViewJoin, minifigViewJoin, PART, MINIFIG, rbColorsTable, rbSetsTable } from '../../catalog/readPort';

/** An entry holds the deleted rows of all tables of an inventory item as
 * JSON; restoring writes them back column by column. */
export type TrashKind = 'set' | 'teil' | 'figur';

/** The first table is the master row. */
const TABLES: Record<TrashKind, { table: string; where: string }[]> = {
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

/** A set takes its uploaded instructions along (foreign key); without them in the entry the undo would lose them.
 * Their table belongs to the sets, which also write them back (InventoryDependencies.restoreInstructions). */
const INSTRUCTIONS = 'instructions';

export const kindTables = (kind: TrashKind): string[] => TABLES[kind].map(t => t.table);

export async function inventoryRows(
  tx: DbInterface,
  l: InventoryReadContract,
  kind: TrashKind,
  values: unknown[],
): Promise<Record<string, unknown[]>> {
  const rows: Record<string, unknown[]> = {};
  const read = async (key: string, table: string, where: string) => {
    const r = await tx.get<{ z: unknown[] }>(
      `SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS z FROM ${table} t WHERE ${where}`,
      values,
    );
    rows[key] = r?.z ?? [];
  };
  for (const { table, where } of TABLES[kind]) await read(table, table, where);
  if (kind === 'set') await read(INSTRUCTIONS, l.instructionsTable(), 'user_id = $1 AND set_number = $2');
  return rows;
}

const LABEL: Record<TrashKind, string> = {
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
  kind: TrashKind,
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

/** The uploaded files an entry's rows own, as the column `files` holds them (migration 0330). `rows` is the SQL
 * of the instructions' rows as JSON. */
const filesOf = (rows: string) =>
  `(SELECT jsonb_agg(jsonb_build_object('path', i ->> 'local_path', 'bytes', i -> 'file_bytes'))
      FROM jsonb_array_elements(${rows}) i WHERE i ->> 'local_path' LIKE '/data/uploads/%')`;

export async function createEntry(
  tx: DbInterface,
  userId: number,
  kind: TrashKind,
  number: string,
  colorId: number | null,
  name: string | null,
  rows: Record<string, unknown[]>,
): Promise<number | null> {
  const r = await tx.get<{ id: number }>(
    `INSERT INTO trash (user_id, type, number, color_id, label, rows, files)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, ${filesOf("$6::jsonb -> 'instructions'")}) RETURNING id`,
    [userId, kind, number, colorId, name, JSON.stringify(rows)],
  );
  return r?.id ?? null;
}

/** As the table delivers them; the table checks `type` via CHECK. */
interface TrashRow {
  id: number;
  user_id: number;
  type: TrashKind;
  number: string;
  color_id: number | null;
  label: string | null;
  color_name: string;
  count: number;
  deleted_at: string;
  purge_at: string;
}

// The unit separator stands in no number and no label, so a hit never reaches from one into the other.
const SEARCHED = `lower(t.number || chr(31) || COALESCE(t.label, '') || chr(31) || COALESCE(c.name, ''))`;
const FOUND = `t.user_id = ANY($1) AND ($2::text IS NULL OR strpos(${SEARCHED}, lower($2)) > 0)`;
const FROM = `FROM trash t LEFT JOIN ${rbColorsTable()} c ON c.id = t.color_id`;

// Microseconds as text: a JavaScript Date cuts them off, and the page would start again at its own last row.
const DELETED_AT = '(extract(epoch FROM t.deleted_at) * 1000000)::bigint';
/** Newest first; the id makes the order unique, as "delete everything" stamps all its entries with one time. */
const ENTRY_KEY: KeyColumn[] = [
  { sql: DELETED_AT, descending: true },
  { sql: 't.id', descending: true },
];

/** One page after the entry `after` of the previous one: entries added or removed meanwhile neither repeat
 * nor skip one. */
export function entries(
  db: DbInterface,
  uids: number[],
  o: { search: string | null; after: KeyValue[] | null; limit: number; offset: number; retentionDays: number },
) {
  const params: unknown[] = [uids, o.search, o.retentionDays, o.limit, o.offset];
  const after = o.after ? `AND ${afterKey(ENTRY_KEY, o.after, params)}` : '';
  return db.all<TrashRow & { at: string }>(
    // Older part labels end in " · <English colour>"; cut it off so the colour shows once, translated.
    `SELECT t.id, t.user_id, t.type, t.number, t.color_id, COALESCE(c.name, '') AS color_name, t.deleted_at,
            CASE WHEN t.type = 'teil' AND c.name IS NOT NULL AND right(t.label, length(c.name) + 3) = ' · ' || c.name
                 THEN left(t.label, -(length(c.name) + 3)) ELSE t.label END AS label,
            (SELECT COALESCE(SUM((a ->> 'quantity')::int), 0)::int
               FROM jsonb_array_elements(COALESCE(
                      t.rows -> 'set_acquisitions', t.rows -> 'part_acquisitions', t.rows -> 'minifig_acquisitions',
                      '[]')) a) AS count,
            t.deleted_at + make_interval(days => $3) AS purge_at,
            ${DELETED_AT}::text AS at
       ${FROM}
      WHERE ${FOUND} ${after}
      ORDER BY t.deleted_at DESC, t.id DESC LIMIT $4 OFFSET $5`,
    params,
  );
}

export async function countEntries(db: DbInterface, uids: number[], search: string | null): Promise<number> {
  return (await db.get<{ n: number }>(`SELECT count(*)::int AS n ${FROM} WHERE ${FOUND}`, [uids, search]))?.n ?? 0;
}

export function lockTrashEntry(tx: DbInterface, id: number, uids: number[]) {
  return tx.get<{
    type: string;
    rows: Record<string, Record<string, unknown>[]> | null;
    number: string;
    user_id: number;
  }>('SELECT * FROM trash WHERE id = $1 AND user_id = ANY($2) FOR UPDATE', [id, uids]);
}

/** Columns that point to something the account may have deleted since: the row comes back without it. A storage
 * location may go once it is empty, and the foreign key would refuse the whole entry until it is purged. */
const IF_STILL_THERE: Record<string, string> = {
  storage_id: `(SELECT l.id FROM storage_locations l WHERE l.id = r.storage_id AND l.user_id = r.user_id)`,
};

/** Tables from TABELLEN, only columns that still exist and are not computed (a deleted one drops out). */
export async function writeBack(
  tx: DbInterface,
  kind: TrashKind,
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
    const values = columns.map(s => IF_STILL_THERE[s] ?? `r."${s}"`).join(', ');
    await tx.run(
      `INSERT INTO ${table} (${names})
       SELECT ${values} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb) r`,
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

/** Entries gone for good, and the paths of the files only they may still have named. */
export interface Purged {
  entries: number;
  files: string[];
}
async function purge(db: DbInterface, where: string, values: unknown[]): Promise<Purged> {
  const rows = await db.all<{ files: { path: string }[] | null }>(
    `DELETE FROM trash WHERE ${where} RETURNING files`,
    values,
  );
  return { entries: rows.length, files: [...new Set(rows.flatMap(r => (r.files ?? []).map(f => f.path)))] };
}

export const removeEntryOfAccount = (db: DbInterface, id: number, uids: number[]) =>
  purge(db, 'id = $1 AND user_id = ANY($2)', [id, uids]);

export const removeAll = (db: DbInterface, uids: number[]) => purge(db, 'user_id = ANY($1)', [uids]);

export const removeOlder = (db: DbInterface, days: number) =>
  purge(db, 'deleted_at < NOW() - make_interval(days => $1)', [days]);

/** Whether an instruction or a trash entry of any account still names the file (migration 0330). */
export async function fileUsed(db: DbInterface, path: string): Promise<boolean> {
  return (await db.get<{ used: boolean }>('SELECT upload_file_used($1) AS used', [path]))?.used !== false;
}

/** The rows of `table` per key as JSON, the shape inventoryRows() gives one item. */
const rowsPer = (table: string, key: string, where: string) =>
  `SELECT ${key}, jsonb_agg(to_jsonb(t)) AS z FROM ${table} t WHERE t.user_id = $1${where} GROUP BY ${key}`;

/** All entries of one kind in one INSERT; same rows and label as putInTrash() per item. $3: the locked master rows. */
const TRASH_ALL: Record<TrashKind, (l: InventoryReadContract) => string> = {
  set: l => `
    WITH own AS (${rowsPer('sets', 'set_number', ' AND t.id = ANY($3)')}),
         p AS (${rowsPer('parts', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         m AS (${rowsPer('minifigs', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         a AS (${rowsPer('set_acquisitions', 'set_number', ' AND t.set_number IN (SELECT set_number FROM own)')}),
         f AS (${rowsPer('set_missing_parts', 'set_number', '')}),
         i AS (${rowsPer(l.instructionsTable(), 'set_number', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows, files)
    SELECT $1::int, $2::text, own.set_number, NULL, NULLIF(rb_sets.name, ''),
           jsonb_build_object('sets', own.z, 'parts', COALESCE(p.z, '[]'), 'minifigs', COALESCE(m.z, '[]'),
                              'set_acquisitions', COALESCE(a.z, '[]'), 'set_missing_parts', COALESCE(f.z, '[]'),
                              'instructions', COALESCE(i.z, '[]')),
           ${filesOf('i.z')}
      FROM own
      LEFT JOIN p USING (set_number) LEFT JOIN m USING (set_number) LEFT JOIN a USING (set_number)
      LEFT JOIN f USING (set_number) LEFT JOIN i USING (set_number)
      LEFT JOIN ${rbSetsTable()} rb_sets ON rb_sets.set_num = own.set_number
    RETURNING id`,
  teil: () => `
    WITH own AS (${rowsPer('parts', 'part_number, color_id', ' AND t.id = ANY($3)')}),
         a AS (${rowsPer('part_acquisitions', 'part_number, color_id', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows)
    SELECT $1::int, $2::text, own.part_number, own.color_id, NULLIF(${PART.name}, ''),
           jsonb_build_object('parts', own.z, 'part_acquisitions', COALESCE(a.z, '[]'))
      FROM own
      LEFT JOIN a USING (part_number, color_id)
      ${partViewJoin('$1::int', 'own.part_number', 'own.color_id')}
    RETURNING id`,
  // German on purpose: stored trash kinds, read by the released app
  figur: () => `
    WITH own AS (${rowsPer('minifigs', 'fig_number', ' AND t.id = ANY($3)')}),
         a AS (${rowsPer('minifig_acquisitions', 'fig_number', '')})
    INSERT INTO trash (user_id, type, number, color_id, label, rows)
    SELECT $1::int, $2::text, own.fig_number, NULL, NULLIF(${MINIFIG.name}, ''),
           jsonb_build_object('minifigs', own.z, 'minifig_acquisitions', COALESCE(a.z, '[]'))
      FROM own
      LEFT JOIN a USING (fig_number)
      ${minifigViewJoin('$1::int', 'own.fig_number')}
    RETURNING id`,
};

/** After the entries, exactly the rows they hold: what was recorded after the lock is in no entry and stays.
 * Acquisitions before their master row. $2: the entries' ids. */
const DELETE_ALL: Record<TrashKind, string[]> = {
  set: ['parts', 'minifigs', 'set_acquisitions', 'sets'].map(
    table => `DELETE FROM ${table} x USING trash t
      WHERE t.id = ANY($2) AND t.user_id = $1 AND x.user_id = $1 AND x.set_number = t.number`,
  ),
  teil: [
    `DELETE FROM part_acquisitions x USING trash t
      WHERE t.id = ANY($2) AND t.user_id = $1 AND x.user_id = $1
        AND x.part_number = t.number AND x.color_id = t.color_id`,
    `DELETE FROM parts x USING trash t
      WHERE t.id = ANY($2) AND t.user_id = $1 AND x.user_id = $1 AND x.source = 'manual'
        AND x.part_number = t.number AND x.color_id = t.color_id`,
  ],
  // German on purpose: stored trash kinds, read by the released app
  figur: [
    `DELETE FROM minifig_acquisitions x USING trash t
      WHERE t.id = ANY($2) AND t.user_id = $1 AND x.user_id = $1 AND x.fig_number = t.number`,
    `DELETE FROM minifigs x USING trash t
      WHERE t.id = ANY($2) AND t.user_id = $1 AND x.user_id = $1 AND x.source = 'manual' AND x.fig_number = t.number`,
  ],
};

/** The master rows of each kind. */
const MASTER_ALL: Record<TrashKind, string> = {
  set: 'SELECT id FROM sets WHERE user_id = $1 ORDER BY id FOR UPDATE',
  teil: "SELECT id FROM parts WHERE user_id = $1 AND source = 'manual' ORDER BY id FOR UPDATE",
  // German on purpose: stored trash kinds, read by the released app
  figur: "SELECT id FROM minifigs WHERE user_id = $1 AND source = 'manual' ORDER BY id FOR UPDATE",
};

/** Locks the account's master rows first and deletes only those: a purchase of a locked item waits, and one
 * recorded meanwhile keeps its item instead of losing it without an entry. Then per kind one INSERT of all
 * entries and the DELETEs. Sets go first: their content takes manual rows with their set number along, as
 * deleting one set does.
 * @returns the new entry ids per kind */
export async function trashEverything(
  tx: DbInterface,
  l: InventoryReadContract,
  uid: number,
): Promise<{ sets: number[]; parts: number[]; minifigs: number[] }> {
  const locked = async (kind: TrashKind) => (await tx.all<{ id: number }>(MASTER_ALL[kind], [uid])).map(r => r.id);
  // German on purpose: stored trash kinds, read by the released app
  const rows = { set: await locked('set'), teil: await locked('teil'), figur: await locked('figur') };
  const trashKind = async (kind: TrashKind) => {
    const ids = (await tx.all<{ id: number }>(TRASH_ALL[kind](l), [uid, kind, rows[kind]])).map(r => r.id);
    for (const sql of DELETE_ALL[kind]) await tx.run(sql, [uid, ids]);
    return ids;
  };
  const sets = await trashKind('set');
  const parts = await trashKind('teil');
  // German on purpose: stored trash kind, read by the released app
  const minifigs = await trashKind('figur');
  return { sets, parts, minifigs };
}
