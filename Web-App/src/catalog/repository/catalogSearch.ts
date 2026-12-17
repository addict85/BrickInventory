import type { DbInterface } from '../../../db/database';
import { LIKE_ESCAPE as E, containsPattern } from '../../../db/likeSearch';
import type { CatalogReadContract } from '../readContract';
import { fromTable } from '../../infra/validate';

export type Theme = { id: number; name: string; parent_id: number | null };

export function themes(db: DbInterface) {
  return db.all<Theme>('SELECT id, name, parent_id FROM rb_themes');
}

export function setsPerTheme(db: DbInterface) {
  return db.all<{ theme_id: number; n: number }>('SELECT theme_id, COUNT(*)::int AS n FROM rb_sets GROUP BY theme_id');
}

export function yearRange(db: DbInterface) {
  return db.get<{ year_min: number | null; year_max: number | null }>(
    'SELECT MIN(year)::int AS year_min, MAX(year)::int AS year_max FROM rb_sets WHERE year > 0',
  );
}

export function setsPerYear(db: DbInterface) {
  return db.all<{ year: number; n: number }>(
    'SELECT year::int AS year, COUNT(*)::int AS n FROM rb_sets WHERE year > 0 GROUP BY year ORDER BY year',
  );
}

export interface CatalogChoice {
  q: string;
  themesIds: number[] | null;
  ofYear?: number | null;
  untilYear?: number | null;
}

/** A capture row ('api': a placeholder or a set fetched for one account) exists because some account recorded
 * the number; only the CSV is everyone's catalog. Shown only to the scope ($1) that holds the set. */
const CAPTURE = `rb.source = 'api'`;
const heldInScope = (l: CatalogReadContract) =>
  `EXISTS (SELECT 1 FROM ${l.setHoldings('= ANY($1)')} h WHERE h.set_number = rb.set_num)`;

/** params[0] must be the scope's account ids. */
function catalogWhere(l: CatalogReadContract, f: CatalogChoice, params: unknown[]): string {
  const where: string[] = [`(NOT ${CAPTURE} OR ${heldInScope(l)})`];
  // "75192" also matches "75192-1".
  if (f.q) {
    params.push(containsPattern(f.q));
    where.push(
      `(rb.set_num ILIKE $${params.length}${E} OR rb.name ILIKE $${params.length}${E}
        OR ${l.aliasMatches('rb.set_num', `$${params.length}`)})`,
    );
  }
  if (f.themesIds) {
    params.push(f.themesIds);
    where.push(`rb.theme_id = ANY($${params.length})`);
  }
  if (f.ofYear) {
    params.push(f.ofYear);
    where.push(`rb.year >= $${params.length}`);
  }
  if (f.untilYear) {
    params.push(f.untilYear);
    where.push(`rb.year <= $${params.length}`);
  }
  return `WHERE ${where.join(' AND ')}`;
}

export function setsPerYearFiltered(
  db: DbInterface,
  l: CatalogReadContract,
  accounts: number[],
  f: CatalogChoice,
  descending: boolean,
) {
  const params: unknown[] = [accounts];
  return db.all<{ year: number | null; n: number }>(
    `SELECT rb.year, COUNT(*)::int AS n FROM rb_sets rb ${catalogWhere(l, f, params)}
                  GROUP BY rb.year ORDER BY rb.year ${descending ? 'DESC NULLS FIRST' : 'ASC NULLS LAST'}`,
    params,
  );
}

const ORDERS = {
  year_desc: 'rb.year DESC, rb.set_num ASC',
  year_asc: 'rb.year ASC, rb.set_num ASC',
  name_asc: 'rb.name ASC, rb.set_num ASC',
  num_asc: 'rb.set_num ASC',
  parts_desc: 'rb.num_parts DESC, rb.set_num ASC',
  parts_asc: 'rb.num_parts ASC, rb.set_num ASC',
} as const;

export interface CatalogSet {
  set_number: string;
  name: string | null;
  year: number | null;
  theme_id: number;
  num_parts: number | null;
  image_url: string | null;
  image_local: string | null;
  owned: boolean;
  owned_quantity: number;
}
const SET_COLUMNS = `rb.set_num AS set_number, rb.name, rb.year, rb.theme_id, rb.num_parts,
            c.image_url, c.image_local,
            (b.set_number IS NOT NULL) AS owned, COALESCE(b.quantity, 0)::int AS owned_quantity`;
const IMAGE_JOIN = 'LEFT JOIN set_catalog c ON c.set_number = rb.set_num';
/** Ownership via the scope ($1) as in wishlist and collection; one row per set, quantities summed. */
const ownershipJoin = (
  l: CatalogReadContract,
) => `LEFT JOIN (SELECT s.set_number, SUM(${l.quantityFrom('sm', 0)})::int AS quantity
                    FROM ${l.setHoldings('= ANY($1)')} s ${l.setQuantityJoin('s', 'sm', '= ANY($1)')}
                   GROUP BY s.set_number) b ON b.set_number = rb.set_num`;

export async function catalogCount(
  db: DbInterface,
  l: CatalogReadContract,
  accounts: number[],
  f: CatalogChoice,
): Promise<number> {
  const params: unknown[] = [accounts];
  return (
    (await db.get<{ n: number }>(`SELECT COUNT(*)::int AS n FROM rb_sets rb ${catalogWhere(l, f, params)}`, params))
      ?.n ?? 0
  );
}

export function catalogRows(
  db: DbInterface,
  l: CatalogReadContract,
  accounts: number[],
  f: CatalogChoice,
  order: unknown,
  limit: number,
  offset: number,
) {
  // fromTable: ?sort=constructor must not yield an inherited property.
  const sortSql = fromTable(ORDERS, order, ORDERS.year_desc);
  const params: unknown[] = [accounts];
  const whereSql = catalogWhere(l, f, params);
  params.push(limit, offset);
  return db.all<CatalogSet>(
    `SELECT ${SET_COLUMNS}
       FROM rb_sets rb
       ${IMAGE_JOIN}
       ${ownershipJoin(l)}
       ${whereSql}
      ORDER BY ${sortSql}
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
}

export function catalogRow(db: DbInterface, l: CatalogReadContract, accounts: number[], setNumber: string) {
  // c.minifigs: Brickset's count, the first source the set detail reads too (SET.minifigs).
  return db.get<CatalogSet & { catalog_minifigs: number | null }>(
    `SELECT ${SET_COLUMNS}, c.minifigs AS catalog_minifigs
       FROM rb_sets rb
       ${IMAGE_JOIN}
       ${ownershipJoin(l)}
      WHERE rb.set_num = $2 AND (b.set_number IS NOT NULL OR NOT ${CAPTURE})`,
    [accounts, setNumber],
  );
}

export async function catalogEmpty(db: DbInterface): Promise<boolean> {
  // Capture rows ('api') exist even without CSV reconciliation.
  return !(await db.get<{ x: number }>("SELECT 1 AS x FROM rb_sets WHERE source = 'csv' LIMIT 1"));
}

export function minifigsOfInventory(db: DbInterface, inventoryId: number) {
  return db.get<{ n: number }>(
    'SELECT COALESCE(SUM(quantity), 0)::int AS n FROM rb_inventory_minifigs WHERE inventory_id = $1',
    [inventoryId],
  );
}
