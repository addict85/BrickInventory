import { cursorBatches } from '../../../db/cursor';
import {
  storages,
  quantitySumSql,
  acquisitionDaySql,
  quantityFrom,
  setQuantityJoin,
  setsTable,
  setAcquisitionsTable,
} from '../../inventory/readPort';
import { inAccountCurrency, accountCurrencyJoin } from '../../settings/readPort';
import { fromTable } from '../../infra/validate';
import { afterKey, type KeyColumn, type KeyValue } from '../../infra/keyset';
import { setValuationJoin } from '../../finances/readPort';
import type { DbInterface, Row } from '../../../db/database';
import { LIKE_ESCAPE as E, containsPattern } from '../../../db/likeSearch';
import { aliasMatches } from '../readPort';
import { setMasterJoin, SET, setCatalogTable, rbSetsTable, rbThemesTable } from '../../catalog/readPort';
import { LOCKS } from '../../infra/lockNamespaces';
import { lockUntilToEnd } from '../../../db/txLock';
import { sharedInstructionsTable } from '../../instructions/readPort';

/** The own account wins if several accounts hold the set. */
export function setInScope(db: DbInterface, ids: number[], setNumber: string, viewerId: number) {
  return db.get<{ set_number: string; user_id: number }>(
    `SELECT set_number, user_id FROM ${setsTable()} sets
      WHERE user_id = ANY($1) AND set_number = $2
      -- The own account wins when several accounts hold the same set: the detail view
      -- shows the own row, not a sibling account's.
      ORDER BY (user_id = $3) DESC
      LIMIT 1`,
    [ids, setNumber, viewerId],
  );
}

export function setEntriesNewestFirst(dbh: DbInterface, userId: number, setNumber: string) {
  return dbh.all<{ id: number; quantity: number; created_at: Date }>(
    `SELECT id, quantity, created_at FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id=$1 AND set_number=$2 ORDER BY created_at DESC, id DESC`,
    [userId, setNumber],
  );
}

/** The whole row, for the trash: restoring writes it back column by column. */
export async function setEntryAsJson(dbh: DbInterface, id: number) {
  return (
    await dbh.get<{ z: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS z FROM ${setAcquisitionsTable()} t WHERE id = $1`,
      [id],
    )
  )?.z;
}

export async function setEntriesAsJson(dbh: DbInterface, userId: number, setNumber: string) {
  return (
    await dbh.all<{ z: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS z FROM ${setAcquisitionsTable()} t WHERE user_id = $1 AND set_number = $2 ORDER BY created_at DESC, id DESC`,
      [userId, setNumber],
    )
  ).map(r => r.z);
}

export function setRowOfAccount(db: DbInterface, userId: number, setNumber: string) {
  return db.get<{ id: number }>(`SELECT id FROM ${setsTable()} sets WHERE user_id = $1 AND set_number = $2`, [
    userId,
    setNumber,
  ]);
}

/** Per set number, then like every other change of this inventory (db/txLock.ts); until the end of the transaction. */
export async function addLockSet(tx: DbInterface, setNumber: string, owner: number) {
  await lockUntilToEnd(tx, LOCKS.SET_ADD, setNumber);
  await lockUntilToEnd(tx, LOCKS.INVENTORY, `${owner}|${setNumber}`);
}

export function entriesWithoutPriceForSet(db: DbInterface, userId: number, setNumber: string) {
  return db.all<{ id: number; condition: string | null }>(
    `SELECT id, condition FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id = $1 AND set_number = $2 AND purchase_price IS NULL ORDER BY id`,
    [userId, setNumber],
  );
}

export function setRowInWriteField(db: DbInterface, wids: number[], setNumber: string, uid: number) {
  return db.get<{ id: number; user_id: number }>(
    `SELECT id, user_id FROM ${setsTable()} sets WHERE user_id = ANY($1) AND set_number=$2
      ORDER BY (user_id = $3) DESC, id ASC LIMIT 1`,
    [wids, setNumber, uid],
  );
}

export function stateNewestSetEntry(db: DbInterface, ownerId: number, setNumber: string) {
  return db.get<{ condition: string | null }>(
    `SELECT condition FROM ${setAcquisitionsTable()} set_acquisitions
          WHERE user_id=$1 AND set_number=$2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
    [ownerId, setNumber],
  );
}

export async function setQuantity(
  dbh: Pick<DbInterface, 'get'>,
  accounts: 'one' | 'scope',
  ids: number | number[],
  setNumber: string,
): Promise<number> {
  return (await dbh.get<{ q: number }>(quantitySumSql(accounts), [ids, setNumber]))?.q ?? 0;
}

// One row per acquisition, so that purchase price, condition and date come back
// 1:1 on re-import.
const SETS_CSV_SQL = `
  SELECT s.set_number,
         -- From the acquisitions only: every set row has one (migration 0032). The LEFT JOIN
         -- keeps an export alive in an unexpected state; COALESCE to 0, because an empty
         -- field would mean "unknown", not "no copies" (as quantityFrom in src/inventory/readPort.ts).
         COALESCE(a.quantity, 0) AS quantity,
         a.purchase_price AS purchase_price,
         COALESCE(a.condition, 'N') AS condition,
         CASE WHEN a.id IS NULL THEN ''
              ELSE TO_CHAR(${acquisitionDaySql('a')}, 'YYYY-MM-DD') END AS acquired_at
    FROM ${setsTable()} s
    LEFT JOIN ${setAcquisitionsTable()} a
           ON a.user_id = s.user_id AND a.set_number = s.set_number
   WHERE s.user_id = $1
   ORDER BY s.set_number ASC, a.created_at ASC, a.id ASC`;

/** In batches through a cursor: inside a transaction. */
export function setsCsvBatches(db: DbInterface, uid: number) {
  return cursorBatches<Record<string, unknown>>(db, SETS_CSV_SQL, [uid]);
}

/** Whitelist instead of interpolation: the value comes from a <select> and must
 * never go into the query unchecked. */
const SET_SORTS = {
  // The set number makes equal dates unique: stable pages, and a keyset continues after any row.
  added_desc: 's.added_at DESC, s.set_number DESC',
  added_asc: 's.added_at ASC, s.set_number ASC',
  name_asc: 's.name ASC NULLS LAST',
  name_desc: 's.name DESC NULLS LAST',
  num_asc: 's.set_number ASC',
  num_desc: 's.set_number DESC',
  year_desc: 's.year DESC NULLS LAST',
  year_asc: 's.year ASC NULLS LAST',
  // The table sorts by the column "bought": the last purchase, as tile and row show it.
  purchase_desc: 'a.last_purchase DESC NULLS LAST, s.added_at DESC',
  purchase_asc: 'a.last_purchase ASC NULLS LAST, s.added_at DESC',
  price_desc: 'COALESCE(a.max_purchase_price, 0) DESC',
  price_asc: 'COALESCE(a.max_purchase_price, 0) ASC',
  // The table's purchase price column: what the whole quantity cost, unpriced sets last.
  purchase_total_desc: 'a.avg_purchase_price * s.quantity DESC NULLS LAST, s.added_at DESC',
  purchase_total_asc: 'a.avg_purchase_price * s.quantity ASC NULLS LAST, s.added_at DESC',
  // quantity comes from the subquery; added_at orders equal quantities deterministically.
  qty_desc: 's.quantity DESC, s.added_at DESC',
  qty_asc: 's.quantity ASC, s.added_at DESC',
};

/** Keyset pages walk the order of the added date; other sorts page with OFFSET. */
const SET_KEYS: Record<string, KeyColumn[]> = {
  added_desc: [
    { sql: 's.added_at', descending: true },
    { sql: 's.set_number', descending: true },
  ],
  added_asc: [
    { sql: 's.added_at', descending: false },
    { sql: 's.set_number', descending: false },
  ],
};
export const SET_KEY_LENGTH = 2;

/** null when the sort has no keyset; the client then pages with `page`. */
export function setKeyColumns(sort: unknown): KeyColumn[] | null {
  return fromTable(SET_KEYS, sort ?? 'added_desc') ?? null;
}

/** A value sort over a stored valuation (src/finances, setValuation()): which tile column, which way. */
type ValueOrder = {
  owner: number;
  scope: string;
  column: 'tile_value_total' | 'tile_pnl_pct';
  descending: boolean;
};

/** Sets without a value last in both directions; equal values keep the list's default order (added_desc),
 * as the in-memory sort over filteredSetNumbers() did. The last column makes the order unique. */
const valueKeys = (descending: boolean): KeyColumn[] => [
  { sql: 's.value_missing', descending: false },
  { sql: 's.sort_value', descending },
  { sql: 's.added_at', descending: true },
  { sql: 's.set_number', descending: true },
];
export const VALUE_KEY_LENGTH = 4;

/** The row's position for the next cursor of a value sort. */
export function valueSortKey(r: {
  value_missing: number;
  sort_value: number | null;
  added_key: string;
  set_number: string;
}): KeyValue[] {
  return [r.value_missing, r.sort_value, r.added_key, r.set_number];
}

/** The row's position for the next cursor. The date as text with microseconds: a JS Date would cut them,
 * and a set added in the same millisecond would be skipped or repeated. */
export function setSortKey(r: { added_key: string; set_number: string }): KeyValue[] {
  return [r.added_key, r.set_number];
}

/** acq_count and used_count are ::int; NUMERIC arrives as number (db/database.ts). */
export type SetListRow = {
  set_number: string;
  added_key: string;
  acq_count: number;
  used_count: number;
  avg_purchase_price: number | null;
  purchase_total: number | null;
  purchase_price_estimated?: boolean | null;
  image_local: string | null;
  owner_ids?: number[] | null;
};

export type SetFilter = {
  search?: unknown;
  theme?: unknown;
  storage?: unknown;
  sort?: unknown;
  page: { size: number; offset: number } | null;
  /** With a page: the total count beside it. */
  count?: boolean;
  themes: boolean;
  /** Only these set numbers (the page a value sort cut). */
  only?: string[] | null;
  /** Keyset: continue after this sort key (setSortKey) instead of skipping `page.offset` rows. */
  after?: KeyValue[] | null;
  /** Instead of `sort`: by a column of the stored valuation; the rows then carry its tile numbers. */
  value?: ValueOrder | null;
};

/** The accounts' sets as subquery `s`. In the household one set, ONE row,
 * even if two children own it: two rows with the same image read
 * like an error. */
function setsSource(uids: number[]): string {
  return uids.length > 1
    ? `(SELECT s.set_number,
               MIN(${SET.name}) AS name, MIN(${SET.year}) AS year, MIN(${SET.theme}) AS theme,
               MIN(${SET.parts}) AS pieces, MIN(${SET.minifigs}) AS minifigs,
               -- The quantity comes from the acquisitions (src/inventory/readPort.ts).
               SUM(${quantityFrom('sm', 0)})::int AS quantity,
               MIN(c.image_url) AS image_url, MIN(c.image_local) AS image_local,
               MIN(s.added_at) AS added_at,
               -- Storage: string_agg instead of MIN. The other columns describe the set and are equal
               -- across accounts; the storage describes the copy, and two children's copies lie in two
               -- boxes. LEFT JOIN, so a set not yet stored stays in the list.
               NULLIF(string_agg(DISTINCT lo.name, ', '), '') AS storage,
               -- Only accounts that hold a copy: a row with quantity 0 stays after its last
               -- acquisition is deleted, but its account owns nothing.
               array_agg(DISTINCT s.user_id) FILTER (WHERE ${quantityFrom('sm', 0)} > 0) AS owner_ids
          FROM ${setsTable()} s
          -- Written out instead of behind a view, so the query shows that name, year and image
          -- come from the catalog. LEFT JOIN: a set without a catalog row stays visible.
          LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
          ${setMasterJoin('s.set_number')}
          LEFT JOIN ${storages()} lo ON lo.id = s.storage_id
          ${setQuantityJoin('s', 'sm', '= ANY($1)')}
         WHERE s.user_id = ANY($1)
         GROUP BY s.set_number) s`
    : // Subquery only because of the storage location: everything below expects the NAME in
      // `storage`, the table carries the ID.
      `(SELECT s.id, s.user_id, s.set_number,
               ${quantityFrom('sm', 0)}::int AS quantity,
               s.added_at, s.updated_at, s.storage_id,
               lo.name AS storage,
               ${SET.name} AS name, ${SET.year} AS year, ${SET.theme} AS theme, ${SET.parts} AS pieces,
               ${SET.minifigs} AS minifigs, c.image_url, c.image_local
          FROM ${setsTable()} s
          LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
          ${setMasterJoin('s.set_number')}
          LEFT JOIN ${storages()} lo ON lo.id = s.storage_id
          ${setQuantityJoin('s', 'sm', '= ANY($1)')}) s`;
}

const SET_COLS = [
  'set_number',
  'name',
  'year',
  'theme',
  'pieces',
  'minifigs',
  'quantity',
  'image_local',
  'image_url',
  'added_at',
  'storage',
]
  .map(c => `s.${c}`)
  .join(', ');

/** Search, theme and storage location as one condition over the set source; $1 is the account list. */
function setListWhere(
  uids: number[],
  f: Pick<SetFilter, 'search' | 'theme' | 'storage' | 'only'>,
): { whereSql: string; params: unknown[] } {
  const { search, theme, storage } = f;
  const where = uids.length > 1 ? [] : ['s.user_id = ANY($1)'];
  const params: unknown[] = [uids];
  if (f.only) {
    params.push(f.only);
    where.push(`s.set_number = ANY($${params.length})`);
  }
  if (theme) {
    params.push(theme);
    where.push(`s.theme = $${params.length}`);
  }
  // An own filter instead of full text: "box 3" should not show every set with "box"
  // in its name.
  if (storage) {
    params.push(String(storage));
    where.push(`s.storage = $${params.length}`);
  }
  if (search) {
    params.push(containsPattern(String(search).toLowerCase()));
    const i = params.length;
    where.push(`(LOWER(s.set_number) LIKE $${i}${E} OR LOWER(s.name) LIKE $${i}${E}
                 OR LOWER(COALESCE(s.theme,'')) LIKE $${i}${E} OR COALESCE(s.year,0)::text LIKE $${i}${E}
                 OR ${aliasMatches('s.set_number', `$${i}`)})`);
  }
  return { whereSql: where.length ? where.join(' AND ') : 'TRUE', params };
}

/** Purchases per set. For the whole list one grouped scan; per set (`lateral`) the rows of one set,
 * for a page already chosen. */
function acquisitionAggregate(lateral = false): string {
  return `SELECT ${lateral ? '' : 'set_number,'}
               MAX(purchase_price) FILTER (WHERE ${inAccountCurrency('set_acquisitions')}) AS max_purchase_price,
               -- Purchase price weighted by quantity: 2x100 and 1x160 make 120, not 130 nor MAX()'s
               -- 160. The tile shows it until a market price is loaded.
               SUM(purchase_price * quantity) FILTER (WHERE purchase_price IS NOT NULL AND ${inAccountCurrency('set_acquisitions')})::numeric
                 / NULLIF(SUM(quantity) FILTER (WHERE purchase_price IS NOT NULL AND ${inAccountCurrency('set_acquisitions')}), 0)
                                                       AS avg_purchase_price,
               -- Only estimated purchase prices: the tile must not call the amount "paid".
               bool_and(price_estimated) FILTER (WHERE purchase_price IS NOT NULL AND ${inAccountCurrency('set_acquisitions')})
                                                       AS purchase_price_estimated,
               -- The tile shows the latest purchase, not when the set was added.
               MAX(set_acquisitions.created_at)        AS last_purchase,
               COUNT(*)                                AS acq_count,
               COUNT(*) FILTER (WHERE condition = 'U') AS used_count
        FROM ${setAcquisitionsTable()} set_acquisitions ${accountCurrencyJoin('set_acquisitions')}
        WHERE set_acquisitions.user_id = ANY($1)${
          lateral
            ? ' AND set_acquisitions.set_number = s.set_number'
            : `
        GROUP BY set_number`
        }`;
}

const PURCHASE_COLS = `a.max_purchase_price, a.avg_purchase_price, a.purchase_price_estimated, a.last_purchase,
      ROUND(a.avg_purchase_price * s.quantity, 2) AS purchase_total,
      COALESCE(a.acq_count, 0)::int AS acq_count, COALESCE(a.used_count, 0)::int AS used_count`;
const ADDED_KEY = `to_char(s.added_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS added_key`;

/** The list's SQL. A sort by the set's own columns chooses the page first and sums only its purchases
 * (LATERAL); a sort by a purchase column needs them for every set and sums them before LIMIT. */
function setListSql(setsFrom: string, ownerCol: string, whereSql: string, orderSql: string, limitSql: string) {
  if (!orderSql.includes('a.'))
    return `WITH page AS (
        SELECT ${SET_COLS}${ownerCol}, ${ADDED_KEY} FROM ${setsFrom}
         WHERE ${whereSql} ORDER BY ${orderSql}${limitSql})
      SELECT s.*, ${PURCHASE_COLS}
        FROM page s
        LEFT JOIN LATERAL (${acquisitionAggregate(true)}) a ON TRUE
       ORDER BY ${orderSql}`;
  // MATERIALIZED: right after a bulk import the statistics still say one row, and the planner
  // then re-ran the grouped purchases once per set (400 sets: 2 s instead of 30 ms).
  return `WITH a AS MATERIALIZED (${acquisitionAggregate()})
      SELECT ${SET_COLS}${ownerCol}, ${ADDED_KEY}, ${PURCHASE_COLS}
      FROM ${setsFrom}
      LEFT JOIN a ON a.set_number = s.set_number
      WHERE ${whereSql} ORDER BY ${orderSql}${limitSql}`;
}

/** The themes of ALL sets, otherwise the select field shrinks while paging. */
function ownedThemes(db: DbInterface, uids: number[]) {
  return db.all<{ theme: string }>(
    `SELECT DISTINCT rt.name AS theme
            FROM ${setsTable()} s JOIN ${rbSetsTable()} rs ON rs.set_num = s.set_number
            JOIN ${rbThemesTable()} rt ON rt.id = rs.theme_id
           WHERE s.user_id = ANY($1) AND rt.name IS NOT NULL AND rt.name <> ''
           ORDER BY rt.name`,
    [uids],
  );
}

/** Several accounts are merged per set; the storage location describes the
 * copy and is therefore enumerated instead of chosen. */
export async function setList(db: DbInterface, uids: number[], f: SetFilter) {
  let setsFrom = setsSource(uids);
  let SET_OWNER_COL = uids.length > 1 ? ', s.owner_ids' : '';
  const { whereSql, params } = setListWhere(uids, f);
  // fromTable: direct access also delivers inherited properties.
  let orderSql = fromTable(SET_SORTS, f.sort, SET_SORTS.added_desc);

  const listParams = [...params];
  let keys = f.after ? setKeyColumns(f.sort) : null;
  if (f.value) {
    listParams.push(f.value.owner, f.value.scope);
    const owner = '$' + (listParams.length - 1);
    const scope = '$' + listParams.length;
    const col = 'v.' + f.value.column;
    setsFrom = `(SELECT s.*, ${col} AS sort_value, (${col} IS NULL)::int AS value_missing,
                        v.tile_price, v.tile_pnl_pct, v.tile_source, v.tile_value_total
                   FROM ${setsFrom}
                   ${setValuationJoin('s.set_number', owner, scope)}) s`;
    SET_OWNER_COL += ', s.sort_value, s.value_missing, s.tile_price, s.tile_pnl_pct, s.tile_source, s.tile_value_total';
    const columns = valueKeys(f.value.descending);
    orderSql = columns.map(c => c.sql + (c.descending ? ' DESC' : ' ASC')).join(', ');
    keys = f.after ? columns : null;
  }
  const where = keys && f.after ? `${whereSql} AND ${afterKey(keys, f.after, listParams)}` : whereSql;
  let limitSql = '';
  if (f.page) {
    listParams.push(f.page.size, keys ? 0 : f.page.offset);
    limitSql = ` LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`;
  }

  // One connection (readTogether): pg runs these one after another; separate connections would each need
  // their own account proof (docs/adr/0007-row-security-with-account-proof.md).
  const [sets, countRow, themeRows] = await Promise.all([
    db.all<Row<SetListRow>>(setListSql(setsFrom, SET_OWNER_COL, where, orderSql, limitSql), listParams),
    f.page && f.count !== false ? setCount(db, uids, f) : Promise.resolve(null),
    // Only on the first page.
    f.themes ? ownedThemes(db, uids) : Promise.resolve(null),
  ]);
  return { sets, countRow, themeRows };
}

export function setCount(db: DbInterface, uids: number[], f: Pick<SetFilter, 'search' | 'theme' | 'storage'>) {
  const { whereSql, params } = setListWhere(uids, f);
  return db.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${setsSource(uids)} WHERE ${whereSql}`, params);
}

/** The filtered set numbers in the list's default order, without the purchase aggregates: a value
 * sort values these first and then reads the full rows of its page only. */
export function filteredSetNumbers(
  db: DbInterface,
  uids: number[],
  f: Pick<SetFilter, 'search' | 'theme' | 'storage'>,
) {
  const { whereSql, params } = setListWhere(uids, f);
  return db.all<{ set_number: string }>(
    `SELECT s.set_number FROM ${setsSource(uids)} WHERE ${whereSql} ORDER BY ${SET_SORTS.added_desc}`,
    params,
  );
}

export function sharedInstructions(db: DbInterface, setNumbers: string[], uids: number[]) {
  return db.all<Row<{ set_number: string }>>(
    `SELECT si.* FROM ${sharedInstructionsTable()} si
                WHERE si.set_number = ANY($1)
                  AND EXISTS (SELECT 1 FROM ${setsTable()} s
                              WHERE s.set_number = si.set_number AND s.user_id = ANY($2))`,
    [setNumbers, uids],
  );
}

/** What a set's answer shows of an own instruction; file_bytes only books the upload quota. */
const OWN_INSTRUCTION_COLUMNS = 'id, user_id, set_number, url, description, local_path, downloaded_at';

export function ownInstructions(db: DbInterface, uids: number[], setNumbers: string[]) {
  return db.all<Row<{ set_number: string }>>(
    `SELECT ${OWN_INSTRUCTION_COLUMNS} FROM instructions WHERE user_id = ANY($1) AND set_number = ANY($2)`,
    [uids, setNumbers],
  );
}

export function setEntryMetrics(db: DbInterface, uids: number[], setNumber: string) {
  return db.get<{
    acq_count: number;
    used_count: number;
    max_purchase_price: number | null;
    avg_purchase_price: number | null;
    purchase_total: number | null;
  }>(
    "SELECT COUNT(*)::int AS acq_count, (COUNT(*) FILTER (WHERE condition='U'))::int AS used_count," +
      ' MAX(purchase_price) AS max_purchase_price,' +
      ' SUM(purchase_price * quantity) FILTER (WHERE purchase_price IS NOT NULL)::numeric' +
      '   / NULLIF(SUM(quantity) FILTER (WHERE purchase_price IS NOT NULL), 0) AS avg_purchase_price,' +
      ' ROUND(SUM(purchase_price * quantity) FILTER (WHERE purchase_price IS NOT NULL)::numeric' +
      '   / NULLIF(SUM(quantity) FILTER (WHERE purchase_price IS NOT NULL), 0) * SUM(quantity), 2) AS purchase_total' +
      ` FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id = ANY($1) AND set_number=$2`,
    [uids, setNumber],
  );
}

/** The own row wins. */
export function setDetailRow(db: DbInterface, uids: number[], setNumber: string, own: number | undefined) {
  return db.get<
    Row<{ set_number: string; name: string | null; image_local: string | null; owner_ids: number[] | null }>
  >(
    `SELECT s.id, s.user_id, s.set_number, s.added_at, s.updated_at, s.storage_id,
              -- Both lists written out, no s.*: it would bring a second name column and make the
              -- reference ambiguous (see setsFrom above).
              ${SET.name} AS name, ${SET.year} AS year, ${SET.theme} AS theme, ${SET.parts} AS pieces,
              ${SET.minifigs} AS minifigs, c.image_url, c.image_local,
              -- Total quantity in view, from the acquisitions; the JOIN on sets keeps it to
              -- accounts that really hold the set.
              (SELECT COALESCE(SUM(a.quantity),0)::int
                 FROM ${setAcquisitionsTable()} a
                 JOIN ${setsTable()} b ON b.user_id = a.user_id AND b.set_number = a.set_number
                WHERE a.user_id = ANY($1) AND a.set_number = s.set_number) AS quantity,
              -- And the storage name across the view; the row only carries storage_id, which no
              -- client reads.
              (SELECT NULLIF(string_agg(DISTINCT lo.name, ', '), '')
                 FROM ${setsTable()} d
                 JOIN ${storages()} lo ON lo.id = d.storage_id
                WHERE d.user_id = ANY($1) AND d.set_number = s.set_number) AS storage,
              -- Owners as in readSets(); attachOwners() turns them into badges.
              (SELECT array_agg(DISTINCT e.user_id ORDER BY e.user_id)
                 FROM ${setsTable()} e WHERE e.user_id = ANY($1) AND e.set_number = s.set_number) AS owner_ids
         FROM ${setsTable()} s
         LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
         ${setMasterJoin('s.set_number')}
        WHERE s.user_id = ANY($1) AND s.set_number = $2
        ORDER BY (s.user_id = $3) DESC, s.id ASC
        LIMIT 1`,
    [uids, setNumber, own],
  );
}

export function ownInstructionsForSet(db: DbInterface, uids: number[], setNumber: string) {
  return db.all<Row<{ set_number: string }>>(
    `SELECT ${OWN_INSTRUCTION_COLUMNS} FROM instructions WHERE user_id = ANY($1) AND set_number = $2`,
    [uids, setNumber],
  );
}

export function ownerForSet(tx: DbInterface, uids: number[], setNumber: string) {
  return tx.all<{ user_id: number }>(
    `SELECT user_id FROM ${setsTable()} sets WHERE user_id = ANY($1) AND set_number = $2`,
    [uids, setNumber],
  );
}
