/**
 * The owner of a share in the API tests. Creating and extending a share need a step-up proof and count
 * against the invitation limit (docs/SECURITY-DESIGN.md), so the owner has a real password and a test that
 * invites many guests starts each invitation with a fresh limit.
 */
const path = require('node:path');

const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
const OWNER_PASSWORD = 'Freigabe-Passwort-1';
/** @type {Promise<string> | undefined} */
let hash;

/** The bcrypt hash of OWNER_PASSWORD for users.password_hash. */
const ownerHash = () => {
  hash ??= bcrypt.hash(OWNER_PASSWORD, 4);
  return hash;
};

/** @param {{ run: (sql: string, args?: unknown[]) => Promise<unknown> }} db */
const freshInviteLimit = db =>
  db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-invite%' OR key LIKE 'share-resend%'`);

module.exports = { OWNER_PASSWORD, ownerHash, freshInviteLimit };
