/** The settings' published read port: the account currency as a join, so that a reader compares
 * prices in the currency the account has today. */

/** Condition: the purchase price is recorded in today's account currency — a
 * price in another currency would falsify averages. The currency comes
 * once per account from [accountCurrencyJoin]. */
export function inAccountCurrency(table: string, alias = 'kw'): string {
  return `${table}.currency = ${alias}.value`;
}

/** The account currency as a JOIN source for [inAccountCurrency]; `accounts` is the statement's placeholder
 * for its account list. OFFSET 0 keeps the subquery whole: merged into the outer query, the function
 * would run several times per purchase (150 ms for 5000 purchases). */
export function accountCurrencyJoin(table: string, accounts = '$1', alias = 'kw'): string {
  return `LEFT JOIN (SELECT id AS user_id, account_currency(id) AS value
                 FROM unnest(${accounts}::int[]) AS account(id) OFFSET 0) ${alias}
            ON ${alias}.user_id = ${table}.user_id`;
}

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users for the runtime role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** user_settings (src/settings). */
export const userSettingsTable = () => 'user_settings';
