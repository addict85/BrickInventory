/** The account's published read port: users and api_tokens belong to the account. Only name and role
 * travel downwards, password and keys stay here. Token families (device keys) are checked by the owner's
 * functions of migration 0223. */
/** Subquery with the columns id, username, is_admin. */
export const ACCOUNTS = '(SELECT id, username, is_admin FROM users)';

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users for the runtime role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** users (src/account). */
export const usersTable = () => 'users';
