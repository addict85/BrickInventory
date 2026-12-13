/** The account's published read port: users and api_tokens belong to the account. Only name and role
 * travel downwards, password and keys stay here; a token family is account plus created_at in
 * milliseconds, as the value travels through JavaScript. */
/** Subquery with the columns id, username, is_admin. */
export const ACCOUNTS = '(SELECT id, username, is_admin FROM users)';

/** Is the family (`account`, `since`) still alive? A condition for WHERE. */
export function familyAlive(account: string, since: string): string {
  return `EXISTS (SELECT 1 FROM api_tokens t WHERE t.user_id = ${account}
  AND date_trunc('milliseconds', t.created_at) = ${since}::timestamptz)`;
}

/** Account and family of the token with hash `hash`; columns `uid`, `since`. */
export function tokenFamilySql(hash: string): string {
  return `SELECT user_id AS uid, date_trunc('milliseconds', created_at) AS since FROM api_tokens WHERE token = ${hash}`;
}
