/**
 * GET /api/v2/settings/export/data via the real route: the ZIP from archiver
 * can be unpacked, contains all five files, and the account's parts
 * are in it, with the byte order mark Excel needs. The test holds the route across an upgrade of
 * archiver or its dependencies.
 *
 * Counter-checks (measured 01.11.2026):
 *   A  in the route `{ name: 'teile.csv' }` → `{ name: 'teil.csv' }` → red:
 *      “all five files" (teil.csv instead of teile.csv)
 *   B  archive.finalize() removed → red: the archive never ends, time limit 60 s
 *   C  (12.12.2026) in withBom() (src/management/dataExport.ts) the '\uFEFF' removed → red: “BOM is missing”
 *   D  (20.12.2026) `.finally(discard)` removed in dataZip() → red: “the temporary file is gone”
 *   E  (20.12.2026) accountGate('dataExport') removed from the route → red: “a second export of the
 *      account waits …” and “… the instance-wide limit answers 503”
 *   F  (20.12.2026) INSTANCE_WIDE without dataExport → red: “… the instance-wide limit answers 503”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { until } = require('../helpers/time');
const db = testData();
// Both tests share the pool: it closes after the last one.
test.after(() => db.pool.end().catch(() => {}));

test("the data export delivers an unpackable ZIP with the account's data", {
  concurrency: 1,
  timeout: 60_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const NAME = `export_zip_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified)
    VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, '3001zip', 5, 'manual')`, [uid]);
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity) VALUES ($1, '3001zip', 5, 7)`,
    [uid],
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-zip-'));
  t.after(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
  });

  const { base } = testServer(_req, { session: { userId: uid }, t });
  const r = await fetch(`${base}/api/v2/settings/export/data`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(Number(r.headers.get('content-length')), body.length, 'sent from a finished file');
  const zip = path.join(dir, 'export.zip');
  fs.writeFileSync(zip, body);
  const { EXPORT_TMP_DIR } = _req('src/infra/appPaths.js');
  const left = () => (fs.existsSync(EXPORT_TMP_DIR) ? fs.readdirSync(EXPORT_TMP_DIR) : []);
  // Removed right after the last byte went out, which the client may see a moment earlier.
  assert.ok(await until(() => left().length === 0), 'the temporary file is gone');

  execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
  const files = fs
    .readdirSync(dir)
    .filter(n => n.endsWith('.csv'))
    .sort();
  assert.deepEqual(
    files,
    ['merkliste.csv', 'minifiguren.csv', 'preisalarme.csv', 'sets.csv', 'teile.csv'],
    'all five files',
  );
  const parts = fs.readFileSync(path.join(dir, 'teile.csv'), 'utf8');
  assert.ok(parts.startsWith('﻿'), 'BOM is missing');
  assert.match(parts, /3001zip/);
});

test('data exports wait for each other: one per account, two on the instance', {
  concurrency: 1,
  timeout: 60_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `export_gate_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
  });
  const { receiptsAccountSpace, ALL_ACCOUNTS } = _req('src/http/accountLimit.js');
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const ask = () => fetch(`${base}/api/v2/settings/export/data`);

  await t.test('a second export of the account waits with 429', async () => {
    const running = await receiptsAccountSpace('dataExport', uid);
    try {
      const r = await ask();
      assert.equal(r.status, 429);
      assert.equal((await r.json()).code, 'too_many_requests');
    } finally {
      running();
    }
  });

  await t.test('above the instance-wide limit answers 503', async () => {
    const others = [
      await receiptsAccountSpace('dataExport', ALL_ACCOUNTS, 2),
      await receiptsAccountSpace('dataExport', ALL_ACCOUNTS, 2),
    ];
    try {
      const r = await ask();
      assert.equal(r.status, 503);
      assert.equal(r.headers.get('retry-after'), '60');
      assert.equal((await r.json()).code, 'server_busy');
    } finally {
      for (const free of others) free();
    }
    assert.ok(await until(async () => (await ask()).status === 200), 'free again once the others are done');
  });
});
