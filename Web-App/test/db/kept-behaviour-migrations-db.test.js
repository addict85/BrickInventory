/**
 * Defaults that changed for new installations only (migration 0321: the language of an account that chose none, 0322: lookups at
 * sites without an interface):
 * an installation with accounts keeps what it had, an empty one takes the new default, and a value already
 * chosen stays. Runs on copies of the tables in a schema of its own (search_path).
 *
 * Counter-checks (seen red, each alone):
 *   A  WHERE EXISTS (…) left out of 0321 or 0322 → red: “an empty installation takes the new defaults”
 *   B  0321 without its INSERT → red: “an installation with accounts keeps …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const SCHEMA = `kept_${process.pid}`;
const DIR = path.join(__dirname, '..', '..', 'db/migrations');
const MIGRATIONS = ['0321-fallback-language.sql', '0322-third-party-lookups.sql'].map(f =>
  fs.readFileSync(path.join(DIR, f), 'utf8'),
);
const KEPT = { brickinstructions_scans: '1', fallback_language: 'de', gift_card_balance_lookup: '1' };

test('changed defaults', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const c = await db.pool.connect();
  t.after(async () => {
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => {});
    c.release();
    await db.pool.end().catch(() => {});
  });
  /** @param {string} before SQL on the empty tables */
  const settingsAfter = async before => {
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}; SET search_path TO ${SCHEMA}`);
    await c.query(`CREATE TABLE users (LIKE public.users INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
      CREATE TABLE global_settings (LIKE public.global_settings INCLUDING ALL); ${before}`);
    for (const sql of MIGRATIONS) await c.query(sql);
    const { rows } = await c.query('SELECT key, value FROM global_settings ORDER BY key');
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
  };
  const account = `INSERT INTO users (id, username, password_hash) VALUES (1, 'a', 'x');`;

  await t.test('an empty installation takes the new defaults', async () => {
    assert.deepEqual(await settingsAfter(''), {});
  });
  await t.test('an installation with accounts keeps what it had', async () => {
    assert.deepEqual(await settingsAfter(account), KEPT);
  });
  await t.test('a chosen value stays', async () => {
    const chosen = `${account} INSERT INTO global_settings (key, value) VALUES ('fallback_language', 'fr');`;
    assert.equal((await settingsAfter(chosen)).fallback_language, 'fr');
  });
});
