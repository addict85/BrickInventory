/**
 * «Rückgängig» for the CSV imports of parts, minifigures, wishlist and price alerts (POST /imports/undo): a row
 * the run created goes (parts and minifigures into the trash), a row that was there before loses only the
 * imported quantity, an overwritten alert gets its old threshold back. Only the account's newest run can be
 * taken back, once, and only by the account that ran it.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  forgetRun() not called after the undo → red: “a second undo is refused” (200 instead of 409)
 * Counter-checks (planned, verify in test phase):
 *   A  importPartRow() without its journal() call → red: “parts: the run is taken back” (409, no import_id)
 *   B  undoHolding() always withdrawing instead of trashing → red: “parts: the run is taken back” (the created
 *      part stays as a row, no trash entry)
 *   C  alertsFromCsv() journalling `previous: null` → red: “alerts: overwritten alert restored” (deleted instead)
 *   E  journalledRun() without forgetOtherRuns() → red: “a newer import replaces the older one” (200)
 *   F  journalOfRun() without `user_id = $1` → red: “another account cannot take the run back” (200)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, asAccount } = require('../helpers/sources');
const { testServer } = require('../helpers/server');
const _req = buildAndRequire();
const { importWorker } = require('../helpers/jobs');
const { dataOrSkip } = require('../helpers/db');
const db = testData();

const P = String(process.pid).slice(-5);
const KEPT = `ukp${P}`;
const NEW_PART = `unp${P}`;
const NEW_FIG = `unf${P}`;

test('CSV import undo for parts, minifigures, wishlist and alerts', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  importWorker(t, _req);
  const names = [`undo_a_${process.pid}`, `undo_b_${process.pid}`];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  const [uid, other] = await Promise.all(
    names.map(
      async n => (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [n])).id,
    ),
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, other]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const { base: otherBase } = testServer(_req, { session: { userId: other }, t });

  const { addManualPart } = _req('src/parts/manualParts.js');
  await asAccount(uid, () =>
    addManualPart(uid, { part_number: KEPT, part_name: 'Kept', color_id: 0, quantity: 2, acquired_at: '2026-01-05' }),
  );
  await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, '10001-1', 'N')`, [uid]);
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code, triggered)
     VALUES ($1, '20001-1', 'N', 'below', 80, 'CHF', true)`,
    [uid],
  );

  /** @param {string} path @param {string} csv @param {string} [at] */
  const upload = async (path, csv, at = base) => {
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'import.csv');
    const r = await fetch(`${at}/api/v2/${path}`, { method: 'POST', body: fd });
    const j = await r.json();
    assert.equal(j.success, true, `import failed: ${JSON.stringify(j)}`);
    return j;
  };
  /** @param {unknown} id @param {string} [at] */
  const undo = (id, at = base) =>
    fetch(`${at}/api/v2/imports/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ import_id: id }),
    });
  /** @param {string} pn */
  const partQuantity = async pn =>
    (
      await db.get(
        'SELECT COALESCE(SUM(quantity), 0)::int AS n FROM part_acquisitions WHERE user_id=$1 AND part_number=$2',
        [uid, pn],
      )
    ).n;

  await t.test('parts: the run is taken back', async () => {
    const r = await upload(
      'parts/import/csv',
      `part_number,part_name,color_id,quantity,acquired_at\n${KEPT},Kept,0,3,2026-02-01\n${NEW_PART},New,0,4,\n`,
    );
    assert.equal(typeof r.import_id, 'string', 'no import_id in the response');
    assert.equal(await partQuantity(KEPT), 5, 'Precondition: topped up');
    const u = await undo(r.import_id);
    assert.equal(u.status, 200);
    assert.deepEqual(await u.json(), { success: true, removed: 1, reduced: 1, restored: 0 });
    assert.equal(await partQuantity(KEPT), 2, 'the copies from before the import stay');
    assert.equal(
      await db.get('SELECT 1 FROM parts WHERE user_id=$1 AND part_number=$2', [uid, NEW_PART]),
      undefined,
      'the created part is still there',
    );
    const trash = await db.all('SELECT number FROM trash WHERE user_id=$1', [uid]);
    assert.deepEqual(
      trash.map((/** @type {{ number: string }} */ x) => x.number),
      [NEW_PART],
    );
  });

  await t.test('a second undo is refused', async () => {
    const r = await upload('parts/import/csv', `part_number,part_name,color_id,quantity\n${NEW_PART},New,0,1\n`);
    assert.equal((await undo(r.import_id)).status, 200);
    const again = await undo(r.import_id);
    assert.equal(again.status, 409);
    assert.equal((await again.json()).code, 'csv_import_undo_unavailable');
  });

  await t.test('minifigures: a created minifigure goes', async () => {
    const r = await upload('minifigs/import/csv', `fig_number,fig_name,quantity,unit_price\n${NEW_FIG},Fig,2,3.5\n`);
    assert.equal((await undo(r.import_id)).status, 200);
    assert.equal(await db.get('SELECT 1 FROM minifigs WHERE user_id=$1 AND fig_number=$2', [uid, NEW_FIG]), undefined);
  });

  await t.test('wishlist: only the new item goes', async () => {
    const r = await upload('wanted/import/csv', 'set_number,condition\n10001-1,N\n10002-1,N\n');
    const u = await undo(r.import_id);
    assert.deepEqual(await u.json(), { success: true, removed: 1, reduced: 0, restored: 0 });
    const left = await db.all('SELECT set_number FROM wanted WHERE user_id=$1 ORDER BY set_number', [uid]);
    assert.deepEqual(
      left.map((/** @type {{ set_number: string }} */ x) => x.set_number),
      ['10001-1'],
    );
  });

  await t.test('alerts: overwritten alert restored, new one removed', async () => {
    const r = await upload(
      'alerts/import/csv',
      'set_number,condition,direction,threshold\n20001-1,N,above,120\n20002-1,N,below,50\n',
    );
    const u = await undo(r.import_id);
    assert.deepEqual(await u.json(), { success: true, removed: 1, reduced: 0, restored: 1 });
    const rows = await db.all(
      'SELECT set_number, direction, threshold::float AS threshold, triggered FROM price_alerts WHERE user_id=$1',
      [uid],
    );
    assert.deepEqual(rows, [{ set_number: '20001-1', direction: 'below', threshold: 80, triggered: true }]);
  });

  await t.test('a newer import replaces the older one', async () => {
    const first = await upload('wanted/import/csv', 'set_number\n10003-1\n');
    await upload('wanted/import/csv', 'set_number\n10004-1\n');
    assert.equal((await undo(first.import_id)).status, 409);
  });

  await t.test('another account cannot take the run back', async () => {
    const r = await upload('wanted/import/csv', 'set_number\n10005-1\n');
    assert.equal((await undo(r.import_id, otherBase)).status, 409);
    assert.ok(await db.get(`SELECT 1 FROM wanted WHERE user_id=$1 AND set_number='10005-1'`, [uid]));
    assert.equal((await undo(r.import_id)).status, 200);
  });
});
