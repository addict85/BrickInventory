/**
 * A manual part typed with its BrickLink number lands under the Rebrickable number, so it gets the
 * catalog's name and image like the same part from a set (migration 0152). Over the real server.
 *
 * Counter-checks (11.12.2026, each alone):
 *   A  addManualPartInternal() without partNumberFromBl() → red “capture by hand” (number stays the
 *      BrickLink one, no name)
 *   B  importPartsCsv() without partNumberFromBl() → red “CSV import”
 *   C  part_number_from_bl() without HAVING count(DISTINCT rb_id) = 1 → red “known and ambiguous
 *      numbers stay”
 *   D  the repair in 0152 without its UPDATE of part_acquisitions → red “parts captured before”
 *      (quantity 0, the acquisition stays under the old number)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testServices, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const MIGRATION = path.join(__dirname, '..', '..', 'db', 'migrations', '0152-part-number-from-bricklink.sql');

test('BrickLink numbers of manual parts become Rebrickable numbers', { concurrency: 1, timeout: 120_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  testSources(t, {
    lookupPart: async () => /** @type {null} */ (null),
    bricklinkRequest: async () => ({ avg_price: '0', qty_avg_price: '0', total_quantity: '0' }),
  });
  const p = process.pid;
  /** @param {number} n */
  const rb = n => `rbn${n}x${p}`;
  /** @param {number} n */
  const bl = n => `bln${n}x${p}`;
  const name = `blnum-${p}`;
  const numbers = [1, 2, 3, 4].map(rb).concat([1, 2, 3, 4].map(bl));
  const cleanup = async () => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    await db.run('DELETE FROM bl_mapping WHERE rb_id = ANY($1)', [numbers]);
    await db.run('DELETE FROM part_catalog WHERE part_number = ANY($1)', [numbers]);
  };
  await cleanup();
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  for (const n of [1, 2, 4]) {
    await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ('part', $1, $2)`, [rb(n), bl(n)]);
    await db.run('INSERT INTO part_catalog (part_number, part_name) VALUES ($1, $2)', [rb(n), `Motor ${n}`]);
  }
  // One BrickLink number for two Rebrickable parts: no unambiguous answer.
  await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ('part', $1, $2)`, [rb(3), bl(2)]);
  const worker = _req('jobs/startJobs.js').startJobWorker(testServices(), { kinds: ['csv_import'], tickMs: 50 });
  t.after(async () => {
    await worker.stop(0);
    await require('../helpers/sources').testAccess().notification.close();
    await cleanup().catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  const manual = async () => {
    const r = await fetch(`${base}/api/v2/parts/manual`);
    return (await r.json()).parts.map(
      (/** @type {{ part_number: unknown, bl_part_number: unknown, part_name: unknown, quantity: unknown }} */ x) => [
        x.part_number,
        x.bl_part_number,
        x.part_name,
        Number(x.quantity),
      ],
    );
  };
  /** @param {string} number */
  const add = async number => {
    const r = await fetch(`${base}/api/v2/parts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ part_number: number, color_id: 0, quantity: 2, unit_price: 66, condition: 'U' }),
    });
    return [r.status, (await r.json()).part_number];
  };

  await t.test('capture by hand', async () => {
    assert.deepEqual(await add(bl(1)), [200, rb(1)]);
    assert.deepEqual(await manual(), [[rb(1), bl(1), 'Motor 1', 2]]);
  });

  await t.test('CSV import', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([`part_number,color_id,quantity\n${bl(4)},0,3\n`], { type: 'text/csv' }), 'x.csv');
    const r = await fetch(`${base}/api/v2/parts/import/csv`, { method: 'POST', body: fd });
    assert.equal(r.status, 200);
    assert.deepEqual(
      (await manual()).find((/** @type {string[]} */ x) => x[0] === rb(4)),
      [rb(4), bl(4), 'Motor 4', 3],
    );
  });

  await t.test('known and ambiguous numbers stay', async () => {
    assert.deepEqual(await add(rb(2)), [200, rb(2)]);
    assert.deepEqual(await add(bl(2)), [200, bl(2)]);
  });

  await t.test('parts captured before are renumbered with their acquisitions', async () => {
    await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, $2, 5, 'manual')`, [
      uid,
      bl(1),
    ]);
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, condition, unit_price, currency)
       VALUES ($1, $2, 5, 4, 'U', 12, 'CHF')`,
      [uid, bl(1)],
    );
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql.slice(sql.indexOf('CREATE TEMP TABLE')));
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const rows = await db.all(
      'SELECT part_number, color_id FROM part_acquisitions WHERE user_id = $1 AND color_id = 5',
      [uid],
    );
    assert.deepEqual(rows, [{ part_number: rb(1), color_id: 5 }]);
    assert.deepEqual(
      (await manual()).find((/** @type {unknown[]} */ x) => x[0] === rb(1) && x[3] === 4),
      [rb(1), bl(1), 'Motor 1', 4],
    );
  });
});
