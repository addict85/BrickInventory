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

/** Every living token family (a token without successor and past none of its deadlines); columns `uid`, `since`. */
export function liveFamiliesSql(): string {
  return `SELECT DISTINCT t.user_id AS uid, date_trunc('milliseconds', t.created_at) AS since FROM api_tokens t
   WHERE t.replaced_by IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
     AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now())`;
}

/** Account and family of the token with hash `hash`; columns `uid`, `since`. */
export function tokenFamilySql(hash: string): string {
  return `SELECT user_id AS uid, date_trunc('milliseconds', created_at) AS since FROM api_tokens WHERE token = ${hash}`;
}

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** users (src/account). */
export const usersTable = () => 'users';
