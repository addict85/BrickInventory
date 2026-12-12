/**
 * Migration 0148 removes the recovery codes of the old kind (unsalted SHA-256, marked by the deadline
 * of 0122) and the deadline column; codes without a deadline stay. The SQL file runs against that old
 * state in a transaction that is rolled back, twice (repeatable).
 *
 * Counter-checks (07.12.2026, each alone, on a copy of the migration — the original is guarded by checksum):
 *   A  the DELETE removed → red “codes of the old kind go …” (the old row stays)
 *   B  the check for the existing column removed → red “… and the file is repeatable” (column missing)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');

const MIGRATION = fs.readFileSync(
  path.join(__dirname, '..', '..', 'db', 'migrations', '0148-legacy-recovery-codes-removed.sql'),
  'utf8',
);

test('codes of the old kind go, new ones stay, and the file is repeatable', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  t.after(() => db.pool.end().catch(() => {}));
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('ALTER TABLE second_factor_codes ADD COLUMN old_valid_until timestamptz');
    const uid = (
      await c.query(`INSERT INTO users (username, password_hash) VALUES ($1,'x') RETURNING id`, [
        `mig148-${process.pid}`,
      ])
    ).rows[0].id;
    await c.query(
      `INSERT INTO second_factor_codes (user_id, code_hash, old_valid_until)
       VALUES ($1, 'old', NOW() + INTERVAL '30 days'), ($1, 'new', NULL)`,
      [uid],
    );
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    const left = await c.query('SELECT code_hash FROM second_factor_codes WHERE user_id = $1', [uid]);
    assert.deepEqual(
      left.rows.map(r => r.code_hash),
      ['new'],
    );
    const column = await c.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'second_factor_codes' AND column_name = 'old_valid_until'`,
    );
    assert.equal(column.rowCount, 0, 'the deadline column stays');
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
});
