/**
 * Addresses and names as the server sees them: the rows hold them sealed (src/infra/personalData.ts), a test
 * that checks what the server stored opens them with the same key. Plaintext rows a test inserted itself
 * come back as they are.
 */

/**
 * @param {(path: string) => any} _req  buildAndRequire() of the test file
 * @param {import('./db').TestDb} db
 * @param {number} uid
 * @returns {Promise<{ id: number, email: string | null, new_email: string | null, email_revert_to: string | null,
 *   first_name: string | null, last_name: string | null } | undefined>}
 */
async function openedUser(_req, db, uid) {
  const p = _req('src/infra/personalData.js');
  const row = await db.get(
    'SELECT id, email, new_email, email_revert_to, first_name, last_name FROM users WHERE id = $1',
    [uid],
  );
  if (!row) return undefined;
  const address = p.accountAddressContext(uid);
  return {
    id: row.id,
    email: p.unseal(row.email, address),
    new_email: p.unseal(row.new_email, address),
    email_revert_to: p.unseal(row.email_revert_to, address),
    first_name: p.unseal(row.first_name, p.accountNameContext(uid, 'first_name')),
    last_name: p.unseal(row.last_name, p.accountNameContext(uid, 'last_name')),
  };
}

/** The id of the account holding `address`, as login and registration find it (by its search value).
 * @param {(path: string) => any} _req @param {import('./db').TestDb} db @param {string} address */
async function accountWithAddress(_req, db, address) {
  const p = _req('src/infra/personalData.js');
  const row = await db.get('SELECT id FROM users WHERE email_search = $1', [p.addressSearch(address)]);
  return row?.id ?? null;
}

module.exports = { openedUser, accountWithAddress };
