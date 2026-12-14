/** The inventory's published read port: its tables (holdings, acquisitions, storage locations) as
 * subqueries with fixed columns, and the quantity rules derived from them. Whoever restructures a table
 * adjusts this file, not every reader; areas above import it, areas below declare the shape in their
 * readContract.ts and get it injected (startup/wiring.ts). Without `accounts` all accounts apply. */
import type { DbInterface } from '../../db/database';
import { onAccounts, type AccountFilter } from '../../db/accounts';
import { colorId } from '../contract/input';

const only = (accounts?: AccountFilter) => (accounts ? ` WHERE ${onAccounts('user_id', accounts)}` : '');

/** Sets in the inventory (src/inventory): id, user_id, set_number, storage_id, added_at. */
export const setHoldings = (accounts?: AccountFilter) =>
  `(SELECT id, user_id, set_number, storage_id, added_at FROM sets${only(accounts)})`;

/** Parts in the inventory (src/inventory): id, user_id, set_number, part_number, color_id, source, storage_id, added_at. */
export const partHoldings = (accounts?: AccountFilter) =>
  `(SELECT id, user_id, set_number, part_number, color_id, source, storage_id, added_at FROM parts${only(accounts)})`;

/** Minifigs in the inventory (src/inventory): id, user_id, set_number, fig_number, source, storage_id. */
export const figHoldings = (accounts?: AccountFilter) =>
  `(SELECT id, user_id, set_number, fig_number, source, storage_id FROM minifigs${only(accounts)})`;

/** Storage locations (src/inventory): id, user_id, name. */
export const storages = (accounts?: AccountFilter) =>
  `(SELECT id, user_id, name FROM storage_locations${only(accounts)})`;

const ACQUISITION = 'id, user_id, quantity, condition, created_at, currency, price_estimated, day';

/** Purchases of a set (src/inventory): the acquisition columns, set_number, purchase_price. */
export const setAcquisitions = (accounts?: AccountFilter) =>
  `(SELECT ${ACQUISITION}, set_number, purchase_price FROM set_acquisitions${only(accounts)})`;

/** Purchases of manual parts (src/inventory): the acquisition columns, part_number, color_id, unit_price. */
export const partAcquisitions = (accounts?: AccountFilter) =>
  `(SELECT ${ACQUISITION}, part_number, color_id, unit_price FROM part_acquisitions${only(accounts)})`;

/** Purchases of manual minifigs (src/inventory): the acquisition columns, fig_number, unit_price. */
export const figAcquisitions = (accounts?: AccountFilter) =>
  `(SELECT ${ACQUISITION}, fig_number, unit_price FROM minifig_acquisitions${only(accounts)})`;

// The quantity of a set — derived, not stored.

/** `::int`: SUM(INTEGER) yields BIGINT, and the driver returns that as a
 * string — otherwise the JSON type of `quantity` would depend on the branch. */
const SUM = 'SUM(a.quantity)::int';

/** Quantity as a subquery in the column list. `basis` is the alias
 * of a row with `user_id` and `set_number` (i.e. `sets`). */
export function quantityScalar(basis: string): string {
  return `COALESCE((SELECT ${SUM} FROM set_acquisitions a
                     WHERE a.user_id = ${basis}.user_id
                       AND a.set_number = ${basis}.set_number), 0)`;
}

/** Quantity as a grouped JOIN source (`<alias>.menge`). `accounts`, e.g.
 * `= ANY($1)`, already filters in the subquery: the planner does not pull the
 * account condition of the JOIN inside and would otherwise sum all accounts. */
export function setQuantityJoin(basis: string, alias = 'sm', accounts?: AccountFilter): string {
  const filter = accounts
    ? `
                      WHERE ${onAccounts('a.user_id', accounts)}`
    : '';
  return `LEFT JOIN (SELECT a.user_id, a.set_number, ${SUM} AS quantity
                       FROM set_acquisitions a${filter}
                      GROUP BY a.user_id, a.set_number) ${alias}
               ON ${alias}.user_id = ${basis}.user_id
              AND ${alias}.set_number = ${basis}.set_number`;
}

/** The quantity column for [setQuantityJoin], never NULL (NULL would make every product
 * NULL). `fehlt`: 0 for a quantity, 1 for a factor. */
export function quantityFrom(alias = 'sm', isMissing: 0 | 1 = 0): string {
  return `COALESCE(${alias}.quantity, ${isMissing})`;
}

/**
 * The quantity of a set across a whole SCOPE, as a finished query.
 * @param accounts 'one' for one account id, 'scope' for a list.
 */
export function quantitySumSql(accounts: 'one' | 'scope'): string {
  return `SELECT COALESCE(${SUM}, 0) AS q
            FROM set_acquisitions a
            JOIN sets s ON s.user_id = a.user_id AND s.set_number = a.set_number
           WHERE a.user_id ${accounts === 'scope' ? '= ANY($1)' : '= $1'}
             AND a.set_number = $2`;
}

/** What a reader needs to be able to do here, and no more: `db` or a transaction. */
type Writer = Pick<DbInterface, 'get'>;

/**
 * The quantity of ONE set row — as a number, not as an SQL snippet.
 */
export async function quantityForSet(userId: number, setNumber: string, dbh: Writer): Promise<number | null> {
  const row = await dbh.get<{ quantity: unknown }>(
    `SELECT ${quantityScalar('s')} AS quantity
       FROM sets s WHERE s.user_id = $1 AND s.set_number = $2`,
    [userId, setNumber],
  );
  return row ? parseInt(String(row.quantity), 10) || 0 : null;
}

// Parts and minifigs still have a quantity column, because it carries two
// meanings.

/** Which inventory. Sets are not here: their column is gone since 0036. */
export interface EntryRow {
  id: number;
  quantity: number;
  purchase_price?: number | null;
  unit_price?: number | null;
  condition: string;
  price_estimated: boolean;
  currency: string | null;
  created_at: Date | null;
  owner_user_id: number;
}

export type StockKind = 'part' | 'fig';

/** Per kind: tables, keys and column names. Once, as a table. */
const KIND = {
  part: {
    holding: 'parts',
    acquisition: 'part_acquisitions',
    catalogTable: 'set_parts',
    number: 'part_number',
    // The color belongs in both keys; "not specified" is 0 in the
    // acquisition, possibly NULL in the inventory row.
    color: true,
  },
  fig: {
    holding: 'minifigs',
    acquisition: 'minifig_acquisitions',
    catalogTable: 'set_minifigs_catalog',
    number: 'fig_number',
    color: false,
  },
} as const;

/** The JOIN sources `<alias>_e` (acquisitions) and `<alias>_k` (catalog) for
 * the quantity of the inventory row `basis`; `accounts` as for [setQuantityJoin]. */
export function quantityJoin(basis: string, kind: StockKind, alias = 'tm', accounts?: AccountFilter): string {
  const a = KIND[kind];
  const colorAcq = a.color ? `, x.color_id AS fk` : '';
  const colorCmp = a.color ? ` AND ${alias}_e.fk = ${basis}.color_id` : '';
  const colorCat = a.color ? ` AND ${alias}_k.color_id = ${basis}.color_id` : '';
  return `LEFT JOIN (SELECT x.user_id, x.${a.number}${colorAcq},
                             SUM(x.quantity)::int AS quantity
                        FROM ${a.acquisition} x${
                          accounts
                            ? `
                       WHERE ${onAccounts('x.user_id', accounts)}`
                            : ''
                        }
                       GROUP BY x.user_id, x.${a.number}${a.color ? ', x.color_id' : ''}) ${alias}_e
               ON ${alias}_e.user_id = ${basis}.user_id
              AND ${alias}_e.${a.number} = ${basis}.${a.number}${colorCmp}
    LEFT JOIN ${a.catalogTable} ${alias}_k
               ON ${alias}_k.set_number = ${basis}.set_number
              AND ${alias}_k.${a.number} = ${basis}.${a.number}${colorCat}`;
}

/**
 * The quantity of the inventory row — the case distinction itself.
 */
export function subsetFrom(basis: string, _kind: StockKind, alias = 'tm'): string {
  return `CASE WHEN COALESCE(${basis}.source, 'set') = 'manual'
               THEN COALESCE(${alias}_e.quantity, 0)
               ELSE COALESCE(${alias}_k.quantity, 1) END`;
}

/**
 * The quantity of ONE manual item — as a number, not as a snippet.
 */
export async function positionQuantity(
  kind: StockKind,
  userId: number,
  keys: (string | number | null)[],
  dbh: Pick<DbInterface, 'get'>,
): Promise<number | null> {
  const a = KIND[kind];
  const color = a.color ? ' AND b.color_id = $3' : '';
  const colorAcq = a.color ? ' AND x.color_id = $3' : '';
  const params = a.color ? [userId, keys[0], colorId(keys[1])] : [userId, keys[0]];
  const row = await dbh.get<{ quantity: unknown }>(
    `SELECT COALESCE((SELECT SUM(x.quantity) FROM ${a.acquisition} x
                       WHERE x.user_id = $1 AND x.${a.number} = $2${colorAcq}), 0)::int AS quantity
       FROM ${a.holding} b
      WHERE b.user_id = $1 AND b.${a.number} = $2${color}
        AND b.source = 'manual'`,
    params,
  );
  return row ? parseInt(String(row.quantity), 10) || 0 : null;
}

/** The day of an acquisition exactly as in the unique index (0070): `day`, for
 * older rows the UTC day. A different expression would not hit the index. */
export function acquisitionDaySql(alias = ''): string {
  const a = alias ? `${alias}.` : '';
  return `COALESCE(${a}day, (${a}created_at AT TIME ZONE 'UTC')::date)`;
}

/** The three acquisition tables; the unique index (migration 0070) covers
 * account, element, day, condition, price, estimate and currency. */
export type AcquisitionKind = 'set' | 'part' | 'fig';
export const ENTRY_TABLES = {
  set: { table: 'set_acquisitions', price: 'purchase_price', keys: ['set_number'] },
  part: { table: 'part_acquisitions', price: 'unit_price', keys: ['part_number', 'color_id'] },
  fig: { table: 'minifig_acquisitions', price: 'unit_price', keys: ['fig_number'] },
} as const;
export const priceColumn = (kind: AcquisitionKind): string => ENTRY_TABLES[kind].price;
export const keyColumns = (kind: AcquisitionKind): readonly string[] => ENTRY_TABLES[kind].keys;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** minifig_acquisitions (src/inventory). */
export const minifigAcquisitionsTable = () => 'minifig_acquisitions';

/** minifigs (src/inventory). */
export const minifigsTable = () => 'minifigs';

/** part_acquisitions (src/inventory). */
export const partAcquisitionsTable = () => 'part_acquisitions';

/** parts (src/inventory). */
export const partsTable = () => 'parts';

/** set_acquisitions (src/inventory). */
export const setAcquisitionsTable = () => 'set_acquisitions';

/** sets (src/inventory). */
export const setsTable = () => 'sets';
