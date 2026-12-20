/**
 * The data export streams: every file is read through a cursor in batches, inside one transaction, and
 * the archive still holds every row. A collection larger than one batch shows both.
 *
 * Counter-checks (each alone):
 *   A  partsCsvBatches() back to `db.all(partsCsvSql(l), [uid])` with one yield → red: “the parts are read
 *      in batches”
 *   B  in csvChunks() only the first batch written (`break` after the first yield) → red: “every part is in
 *      the archive”
 *   D  (20.12.2026) dataZip() raises idle_in_transaction_session_timeout again for a slow reader → red:
 *      “the transaction keeps the normal idle limit”
 *   C  dataZip() without k.transact() (the cursors then run outside a transaction) → red: the request fails,
 *      “the export answers 200”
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

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const pg = require(path.join(ROOT, 'node_modules', 'pg'));
const db = testData();

const PARTS = 2500;

test('the data export reads through cursors and keeps every row', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `export_stream_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1, 'stream' || g, 1, 'manual' FROM generate_series(1, $2) g`,
    [uid, PARTS],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity)
     SELECT $1, 'stream' || g, 1, 2 FROM generate_series(1, $2) g`,
    [uid, PARTS],
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-stream-'));
  /** @type {string[]} */
  const sent = [];
  const proto = pg.Client.prototype;
  const query = proto.query;
  proto.query = function (/** @type {any[]} */ ...a) {
    const text = typeof a[0] === 'string' ? a[0] : a[0]?.text;
    if (typeof text === 'string') sent.push(text.trim());
    return query.apply(this, a);
  };
  t.after(async () => {
    proto.query = query;
    fs.rmSync(dir, { recursive: true, force: true });
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });

  const { base } = testServer(_req, { session: { userId: uid }, t });
  const r = await fetch(`${base}/api/v2/settings/export/data`);
  assert.equal(r.status, 200, 'the export answers 200');
  const zip = path.join(dir, 'export.zip');
  fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);

  const lines = fs.readFileSync(path.join(dir, 'teile.csv'), 'utf8').trim().split('\r\n');
  assert.equal(lines.length, PARTS + 1, 'every part is in the archive');
  assert.equal(new Set(lines.slice(1).map(l => l.split(',')[0])).size, PARTS);

  assert.deepEqual(
    sent.filter(s => s.includes('idle_in_transaction')),
    [],
    'the transaction keeps the normal idle limit',
  );
  const declared = sent.filter(s => s.startsWith('DECLARE'));
  assert.equal(declared.length, 5, 'one cursor per file');
  const fetches = sent.filter(s => s.startsWith('FETCH'));
  assert.ok(fetches.length >= Math.ceil(PARTS / 1000) + 4, 'the parts are read in batches');
});
