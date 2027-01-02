/**
 * A set moved to another account takes its instructions along, also when that account already has its own for it:
 * the row of the source goes with the set, so what is not carried over is lost for good.
 *
 * Counter-check (2.1.2027, patch under test-counterchecks/):
 *   A  copyInstructions() only when the target has none → red: “the instructions of both accounts are kept”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { holdsSet, quantityOf } = require('../helpers/inventory');
const { testServer } = require('../helpers/server');

const SN = '10294-1';

test('the instructions of both accounts are kept', { timeout: 60_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  /** @type {number[]} */
  const ids = [];
  for (const name of ['from', 'to'])
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, password_hash, is_active, email_verified)
           VALUES ($1, 'x', true, true) RETURNING id`,
          [`mi-${name}-${process.pid}`],
        )
      ).id,
    );
  const [from, to] = ids;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [from, to]);
  await holdsSet(db, from, SN, 1);
  await holdsSet(db, to, SN, 1);
  const own = (/** @type {number} */ uid, /** @type {string} */ name, bytes = 10) =>
    db.run(
      `INSERT INTO instructions (user_id, set_number, url, description, local_path, file_bytes)
       VALUES ($1, $2, $3, $4, $3, $5)`,
      [uid, SN, `/data/uploads/${name}.pdf`, name, bytes],
    );
  await own(from, 'scan', 4000);
  await own(from, 'shared');
  await own(to, 'shared');
  await own(to, 'booklet');

  const { base } = testServer(_req, { session: { userId: from, username: 'from' }, t });
  const acquisitions = (await db.all('SELECT id FROM set_acquisitions WHERE user_id = $1', [from])).map(r => r.id);
  const r = await fetch(`${base}/api/v2/sets/${SN}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_user_id: from, to_user_id: to, acquisition_ids: acquisitions }),
  });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(await quantityOf(db, to, SN), 2);

  const rows = await db.all(
    'SELECT user_id, description, file_bytes::int AS bytes FROM instructions WHERE user_id = ANY($1) ORDER BY 2',
    [ids],
  );
  assert.deepEqual(rows, [
    { user_id: to, description: 'booklet', bytes: 10 },
    { user_id: to, description: 'scan', bytes: 4000 },
    { user_id: to, description: 'shared', bytes: 10 },
  ]);
});
