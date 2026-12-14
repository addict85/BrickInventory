/** The wanted list's published read port. Whether a set counts spans holdings, wanted list and price
 * alerts; the wanted list is the highest of the three owners, so the rule lives here once and the
 * images and the catalog below get it injected. */
import { onAccounts, type AccountFilter } from '../../db/accounts';

const only = (accounts?: AccountFilter) => (accounts ? ` WHERE ${onAccounts('user_id', accounts)}` : '');

/** A set counts as long as an account holds, wants or watches it: only then does it need an image,
 * a master row and a price. */
const COUNTS = [
  { table: 'sets', owned: true },
  { table: 'wanted', owned: false },
  { table: 'price_alerts', owned: false },
] as const;

/** Condition: the set `number` (an SQL expression) is owned, wanted or watched by some account; the
 * catalog keeps such sets when it swaps and fetches their images first. */
export const setCounts = (number: string) =>
  `(${COUNTS.map(row => `EXISTS (SELECT 1 FROM ${row.table} WHERE set_number = ${number})`).join(' OR ')})`;

/** Query: per set that counts for `accounts`, set_number and owned (held, not only wanted). */
export const countedSets = (accounts?: AccountFilter) =>
  `SELECT set_number, bool_or(owned) AS owned FROM (
     ${COUNTS.map(row => `SELECT set_number, ${row.owned} AS owned FROM ${row.table}${only(accounts)}`).join('\n     UNION ALL ')}) t
   GROUP BY set_number`;

/** Query: the accounts that hold, want or watch the set `$1`, ordered. */
export const accountsCounting = () =>
  `${COUNTS.map(row => `SELECT user_id FROM ${row.table} WHERE set_number = $1`).join('\n   UNION ')} ORDER BY 1`;
