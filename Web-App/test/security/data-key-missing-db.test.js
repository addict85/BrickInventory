/**
 * A missing data key file is only created for a database that has never held a secret. Once a start had a key
 * (marker in run_state, or the older secrets-v2 marker), a start without one refuses instead of creating a new
 * key that would lock away every TOTP secret and voucher; DATA_KEY_CREATE=1 is the operator's way through.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  prepareDataKey() without the marker check (dataKey() at once) → red: “a database with secrets and no key
 *      refuses the start …” (a new key file appears)
 *   B  the LEGACY_STOCK_BRAND half of the check dropped → red: “… the older marker counts too”
 *   C  the marker never written → red: “a fresh database gets a key and the marker”
 *   D  DATA_KEY_CREATE ignored → red: “DATA_KEY_CREATE=1 creates a new key anyway”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-key-missing-'));
const S = require('../helpers/sources');
S.environment({ DATA_KEY: undefined, DATA_KEY_FILE: path.join(dir, 'data-key'), DATA_KEY_CREATE: undefined });
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = S.testData();
const { prepareDataKey, DATA_KEY_IN_USE, LEGACY_STOCK_BRAND, StartRefused } = _req('startup/database.js');
const { inSystemContext } = _req('src/infra/accountContext.js');
// Both tests use the pool: it ends with the file.
test.after(() => db.pool.end().catch(() => {}));

test('a missing data key', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const markers = [DATA_KEY_IN_USE, LEGACY_STOCK_BRAND];
  const saved = await db.all('SELECT key, value FROM run_state WHERE key = ANY($1)', [markers]);
  t.after(async () => {
    await db.run('DELETE FROM run_state WHERE key = ANY($1)', [markers]).catch(() => {});
    for (const r of saved)
      await db.run('INSERT INTO run_state (key, value) VALUES ($1, $2)', [r.key, r.value]).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const d = S.testServices();
  const prepare = () => inSystemContext('Test', () => prepareDataKey(d));
  const keyThere = () => fs.existsSync(path.join(dir, 'data-key'));

  await t.test('a database with secrets and no key refuses the start, and creates no key', async () => {
    await db.run('DELETE FROM run_state WHERE key = ANY($1)', [markers]);
    await db.run('INSERT INTO run_state (key, value) VALUES ($1, $2)', [DATA_KEY_IN_USE, '2026-12-01T00:00:00Z']);
    await assert.rejects(prepare(), e => e instanceof StartRefused && /DATA_KEY_CREATE=1/.test(String(e)));
    assert.equal(keyThere(), false);
  });

  await t.test('… the older marker counts too', async () => {
    await db.run('DELETE FROM run_state WHERE key = ANY($1)', [markers]);
    await db.run('INSERT INTO run_state (key, value) VALUES ($1, $2)', [LEGACY_STOCK_BRAND, '2026-11-01T00:00:00Z']);
    await assert.rejects(prepare(), StartRefused);
    assert.equal(keyThere(), false);
  });

  await t.test('DATA_KEY_CREATE=1 creates a new key anyway', async () => {
    S.environment({ DATA_KEY_CREATE: '1' });
    t.after(() => S.environment({ DATA_KEY_CREATE: undefined }));
    await prepare();
    assert.equal(keyThere(), true);
    fs.rmSync(path.join(dir, 'data-key'));
  });
});

test('a fresh database gets a key and the marker', { concurrency: 1 }, async t => {
  // A process of its own: the key above is remembered for the process (src/infra/processWide.ts).
  if (!(await dataOrSkip(t, _req))) return;
  const { spawnSync } = require('node:child_process');
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'data-key-fresh-'));
  t.after(() => fs.rmSync(fresh, { recursive: true, force: true }));
  await db.run('DELETE FROM run_state WHERE key = ANY($1)', [[DATA_KEY_IN_USE, LEGACY_STOCK_BRAND]]);
  const script = `
    const S = require(${JSON.stringify(require.resolve('../helpers/sources'))});
    const _req = S.buildAndRequire();
    const { prepareDataKey } = _req('startup/database.js');
    const { inSystemContext } = _req('src/infra/accountContext.js');
    inSystemContext('Test', () => prepareDataKey(S.testServices())).then(
      () => process.exit(0),
      e => { console.error(e.message); process.exit(1); },
    );`;
  const r = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: { ...process.env, DATA_KEY: '', DATA_KEY_FILE: path.join(fresh, 'data-key'), DATA_KEY_CREATE: '' },
    timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(fresh, 'data-key')), true);
  assert.ok(await db.get('SELECT 1 FROM run_state WHERE key = $1', [DATA_KEY_IN_USE]));
});
