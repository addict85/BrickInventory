/**
 * Deleting the last purchase of a set, part or figure takes the item along. It goes through the trash like the
 * item's own deletion, so its storage location, missing parts and purchase come back with the undo.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  the set's removeItem() without putInTrash() → red: “the last purchase of a set”
 *   B  the same for the part → red: “the last purchase of a part”
 *   C  the same for the figure → red: “the last purchase of a figure”
 *   D  deleteAcquisition() removes the purchase before the entry is made → red: “the last purchase of a part” (it
 *      comes back without its purchase)
 *   E  deleteAcquisition() takes every purchase for the last one → red: “one of two purchases”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');
const db = S.testData();

test('deleting the last purchase', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `last_purchase_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  /** @param {string} method @param {string} at @param {object} [body] */
  const call = async (method, at, body) => {
    const r = await fetch(`${base}/api/v2${at}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: /** @type {any} */ (await r.json()) };
  };
  /** Everything the account holds, without the versions a restore renews. */
  const holding = async () => {
    /** @type {Record<string, unknown[]>} */
    const all = {};
    for (const table of [
      'sets',
      'parts',
      'minifigs',
      'set_acquisitions',
      'part_acquisitions',
      'minifig_acquisitions',
      'set_missing_parts',
    ])
      all[table] = (
        await db.all(`SELECT to_jsonb(x) - 'version' AS z FROM ${table} x WHERE user_id = $1 ORDER BY 1`, [uid])
      ).map((/** @type {{ z: unknown }} */ r) => r.z);
    return all;
  };
  /** @param {string} at the item's address */
  const purchases = async at => (await call('GET', `${at}/acquisitions`)).body.acquisitions;
  /** Deletes the only purchase, then takes it back. @param {string} at */
  const thereAndBack = async at => {
    const before = await holding();
    const [only] = await purchases(at);
    const del = await call('DELETE', `${at}/acquisitions/${only.id}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.equal(del.body.new_quantity, 0);
    assert.equal(del.body.trash?.length, 1, 'the answer names the trash entry');
    assert.notDeepEqual(await holding(), before);
    assert.equal((await call('POST', `/trash/${del.body.trash[0]}/restore`)).status, 200);
    assert.deepEqual(await holding(), before);
  };

  const SET = '91003-1';
  await inv.catalogSet(db, SET, { name: 'Last purchase' });
  await inv.holdsSet(db, uid, SET, 1, { price: 10 });
  await inv.holdsPart(db, uid, '91003p', { setNumber: SET, quantity: 4, colorId: 5 });
  await inv.holdsPart(db, uid, '91004p', { quantity: 2, colorId: 5, price: 1.5 });
  await inv.holdsMinifig(db, uid, 'fig-91003', { quantity: 1, price: 4 });

  await t.test('the last purchase of a set', async () => {
    assert.equal((await call('PUT', `/sets/${SET}/storage`, { storage: 'Kiste 1' })).status, 200);
    const missing = {
      parts: [{ part_number: '91003p', color_id: 5, quantity: 2 }],
      minifigs: /** @type {object[]} */ ([]),
    };
    const set = await call('PUT', `/sets/${SET}/missing-parts`, missing);
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal((await holding()).set_missing_parts?.length, 1);
    await thereAndBack(`/sets/${SET}`);
  });
  await t.test('the last purchase of a part', () => thereAndBack('/parts/91004p/5'));
  await t.test('the last purchase of a figure', () => thereAndBack('/minifigs/fig-91003'));

  await t.test('one of two purchases goes alone', async () => {
    const second = await call('POST', '/parts', {
      part_number: '91004p',
      color_id: 5,
      part_name: 'x',
      quantity: 3,
      unit_price: 9,
      condition: 'U',
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const [first] = (await purchases('/parts/91004p/5')).filter((/** @type {any} */ a) => a.condition === 'N');
    const del = await call('DELETE', `/parts/91004p/5/acquisitions/${first.id}`);
    assert.deepEqual([del.body.new_quantity, del.body.trash], [3, undefined]);
    assert.equal((await purchases('/parts/91004p/5')).length, 1);
  });
});
