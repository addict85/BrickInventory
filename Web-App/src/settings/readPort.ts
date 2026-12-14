/** The settings' published read port: the account currency as a join, so that a reader compares
 * prices in the currency the account has today. */

/** Condition: the purchase price is recorded in today's account currency — a
 * price in another currency would falsify averages. The currency comes
 * once per query from [accountCurrencyJoin]. */
export function inAccountCurrency(table: string, alias = 'kw'): string {
  return `${table}.currency = COALESCE(${alias}.value, account_currency(${table}.user_id))`;
}

/** The account currency as a JOIN source for [inAccountCurrency]. */
export function accountCurrencyJoin(table: string, alias = 'kw'): string {
  return `LEFT JOIN user_settings ${alias}
            ON ${alias}.user_id = ${table}.user_id AND ${alias}.key = 'currency'`;
}

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** user_settings (src/settings). */
export const userSettingsTable = () => 'user_settings';
