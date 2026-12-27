// The collection list: filters, sort orders with their keyset columns, one page and its count.

import { storages, quantityFrom, setQuantityJoin, setsTable, setAcquisitionsTable } from '../../inventory/readPort';
import { inAccountCurrency, accountCurrencyJoin } from '../../settings/readPort';
import { fromTable } from '../../infra/validate';
import { afterKey, type KeyColumn, type KeyValue } from '../../infra/keyset';
import { setValuationJoin } from '../../finances/readPort';
import type { DbInterface, Row } from '../../../db/database';
import { LIKE_ESCAPE as E, containsPattern } from '../../../db/likeSearch';
import { aliasMatches } from '../readPort';
import { setMasterJoin, SET, setCatalogTable, rbSetsTable, rbThemesTable } from '../../catalog/readPort';

/** `purchases`: the order reads a column of the purchases (alias `a`), so they are summed before LIMIT. */
type SetSort = { order: string; purchases?: true };

/** Whitelist instead of interpolation: the value comes from a <select> and must
 * never go into the query unchecked. The set number last makes every order unique: with equal
 * years or prices, OFFSET pages would otherwise repeat some sets and leave others out. */
const SET_SORTS = {
  added_desc: { order: 's.added_at DESC, s.set_number DESC' },
  added_asc: { order: 's.added_at ASC, s.set_number ASC' },
  name_asc: { order: 's.name ASC NULLS LAST, s.set_number ASC' },
  name_desc: { order: 's.name DESC NULLS LAST, s.set_number ASC' },
  num_asc: { order: 's.set_number ASC' },
  num_desc: { order: 's.set_number DESC' },
  year_desc: { order: 's.year DESC NULLS LAST, s.set_number ASC' },
  year_asc: { order: 's.year ASC NULLS LAST, s.set_number ASC' },
  // The table sorts by the column "bought": the last purchase, as tile and row show it.
  purchase_desc: { order: 'a.last_purchase DESC NULLS LAST, s.added_at DESC, s.set_number DESC', purchases: true },
  purchase_asc: { order: 'a.last_purchase ASC NULLS LAST, s.added_at DESC, s.set_number DESC', purchases: true },
  price_desc: { order: 'COALESCE(a.max_purchase_price, 0) DESC, s.set_number ASC', purchases: true },
  price_asc: { order: 'COALESCE(a.max_purchase_price, 0) ASC, s.set_number ASC', purchases: true },
  // The table's purchase price column: what the whole quantity cost, unpriced sets last.
  purchase_total_desc: {
    order: 'a.avg_purchase_price * s.quantity DESC NULLS LAST, s.added_at DESC, s.set_number DESC',
    purchases: true,
  },
  purchase_total_asc: {
    order: 'a.avg_purchase_price * s.quantity ASC NULLS LAST, s.added_at DESC, s.set_number DESC',
    purchases: true,
  },
  // quantity comes from the subquery.
  qty_desc: { order: 's.quantity DESC, s.added_at DESC, s.set_number DESC' },
  qty_asc: { order: 's.quantity ASC, s.added_at DESC, s.set_number DESC' },
} satisfies Record<string, SetSort>;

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
  name: string | null;
  year: number | null;
  theme: string | null;
  pieces: number | null;
  minifigs: number | null;
  quantity: number;
  image_url: string | null;
  storage: string | null;
  added_at: Date | null;
  added_key: string;
  last_purchase: Date | null;
  acq_count: number;
  used_count: number;
  max_purchase_price: number | null;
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
function setListSql(setsFrom: string, ownerCol: string, whereSql: string, sort: SetSort, limitSql: string) {
  const orderSql = sort.order;
  if (!sort.purchases)
    return `WITH page AS (
        SELECT ${SET_COLS}${ownerCol}, ${ADDED_KEY} FROM ${setsFrom}
         WHERE ${whereSql} ORDER BY ${orderSql}${limitSql})
      SELECT s.*, ${PURCHASE_COLS}
        FROM page s
        LEFT JOIN LATERAL (${acquisitionAggregate(true)}) a ON TRUE
       ORDER BY ${orderSql}`;
  // MATERIALIZED: right after a bulk import the statistics still say one row, and the planner
  // would re-run the grouped purchases once per set instead of once per page.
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
  let sort = fromTable<SetSort>(SET_SORTS, f.sort, SET_SORTS.added_desc);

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
    sort = { order: columns.map(c => c.sql + (c.descending ? ' DESC' : ' ASC')).join(', ') };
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
    db.all<Row<SetListRow>>(setListSql(setsFrom, SET_OWNER_COL, where, sort, limitSql), listParams),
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
    `SELECT s.set_number FROM ${setsSource(uids)} WHERE ${whereSql} ORDER BY ${SET_SORTS.added_desc.order}`,
    params,
  );
}
