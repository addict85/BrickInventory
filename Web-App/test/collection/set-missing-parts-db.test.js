/**
 * What one copy of an owned set lacks: stored whole with the set, per account, and counted in its detail.
 * It goes where the set goes (trash and back, another account, another number, the CSV export and import)
 * and never where the account has no rights.
 *
 * Counter-checks (measured 26.12.2026, each alone):
 *   A  replaceMissing() without the DELETE → red: “a list replaces the one before …” (duplicate key, 500)
 *   B  `set_missing_parts` out of TABLES.set and TRASH_ALL (repository/trash.ts) → red: “the trash gives the
 *      list back …”
 *   C  copyMissing() left out of setMove.ts → red: “a moved set takes its list along …”
 *   D  writeMissingParts() writing for the requester instead of the set's holder → red: “a stranger neither reads
 *      nor writes …” (the sub-account's list stays empty)
 *   E  the list left out of createSet() in addSet.ts → red: “an export brings the list back …”
 *   G  boundedMissing() returning the rows as sent → red: “nobody lacks more than the set has …”
 *   F  the update of set_missing_parts left out of renumberHoldings() → red: “a renumbered set keeps its list”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');
const db = testData();

const SN = '91126-1';
const LIST = {
  parts: [
    { part_number: '3001', color_id: 4, quantity: 2 },
    { part_number: '3062b', color_id: 0, quantity: 1 },
  ],
  minifigs: [{ fig_number: 'fig-000123', quantity: 1 }],
};
/** @type {{ parts: object[], minifigs: object[] }} */
const NONE = { parts: [], minifigs: [] };

test('missing parts of an owned set', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  /** @param {string} name */
  const account = async name =>
    Number(
      (
        await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [
          `${name}-${process.pid}`,
        ])
      ).id,
    );
  const [main, sub, stranger] = [await account('mp-main'), await account('mp-sub'), await account('mp-stranger')];
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1,$2)', [main, sub]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[main, sub, stranger]]);
    await db.pool.end().catch(() => {});
  });

  /** @param {number} userId */
  const client = userId => {
    const { base } = testServer(_req, { session: { userId }, t });
    /** @param {string} method @param {string} path @param {object} [body] */
    const call = async (method, path, body) => {
      const r = await fetch(`${base}/api/v2${path}`, {
        method,
        ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    };
    return {
      call,
      read: async (sn = SN) => (await call('GET', `/sets/${sn}/missing-parts`)).body,
      write: (/** @type {object} */ list, sn = SN) => call('PUT', `/sets/${sn}/missing-parts`, list),
      count: async (sn = SN) => (await call('GET', `/sets/${sn}`)).body.set?.missing_parts,
    };
  };
  const owner = client(main);
  /** @param {{ parts: object[], minifigs: object[] }} r */
  const listOf = r => ({ parts: r.parts, minifigs: r.minifigs });

  await t.test('a list replaces the one before, and the detail counts its pieces', async () => {
    assert.deepEqual(
      { owned: (await owner.read()).owned, status: (await owner.write(LIST)).status },
      { owned: false, status: 404 },
      'a set nobody holds takes a list',
    );
    await holdsSet(db, main, SN, 2);
    assert.equal(await owner.count(), 0);
    const first = await owner.write({ ...NONE, parts: [{ part_number: '3003', color_id: 1, quantity: 7 }] });
    assert.deepEqual([first.status, first.body.missing_total], [200, 7]);
    const r = await owner.write(LIST);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(listOf(await owner.read('91126')), LIST, 'the number without its version is another set');
    assert.equal(await owner.count(), 4, 'two copies must not double what one lacks');
    const again = await owner.write(LIST);
    assert.deepEqual([again.status, again.body.missing_total], [200, 4], 'a repeat is no repeat');
  });

  await t.test('a list outside its limits is refused and changes nothing', async () => {
    const part = { part_number: '3001', color_id: 4, quantity: 1 };
    for (const [why, list] of /** @type {[string, object][]} */ ([
      ['nothing missing as a row', { ...NONE, parts: [{ ...part, quantity: 0 }] }],
      ['too many rows', { ...NONE, parts: Array.from({ length: 2001 }, (_, i) => ({ ...part, color_id: i })) }],
      ['half a list', { parts: [] }],
    ]))
      assert.equal((await owner.write(list)).status, 400, why);
    assert.deepEqual(listOf(await owner.read()), LIST);
    const twice = { ...NONE, parts: [part, { ...part, quantity: 3 }] };
    assert.deepEqual((await owner.write(twice)).body.parts, [{ ...part, quantity: 3 }], 'one row named twice');
    await owner.write(LIST);
  });

  await t.test('nobody lacks more than the set has; a part no catalog knows stays as sent', async () => {
    const sn = '91127-1';
    await holdsSet(db, main, sn);
    await db.run(
      `INSERT INTO set_parts (set_number, part_number, color_id, quantity) VALUES ($1,'3001',4,3), ($1,'3003',1,2)`,
      [sn],
    );
    await db.run(
      `INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ('fig-000777','F') ON CONFLICT DO NOTHING`,
    );
    await db.run(`INSERT INTO set_minifigs (set_number, fig_number, quantity) VALUES ($1,'fig-000777',1)`, [sn]);
    const r = await owner.write(
      {
        parts: [
          { part_number: '3001', color_id: 4, quantity: 5 },
          { part_number: '3003', color_id: 1, quantity: 1 },
          { part_number: '9999x', color_id: 0, quantity: 7 },
        ],
        minifigs: [{ fig_number: 'fig-000777', quantity: 4 }],
      },
      sn,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(
      [...r.body.parts, ...r.body.minifigs].map((/** @type {{ quantity: number }} */ p) => p.quantity),
      [3, 1, 7, 1],
    );
    await owner.write(NONE, sn);
  });

  await t.test(
    'a stranger neither reads nor writes it, a sub-account not either; the main account sees both',
    async () => {
      for (const [who, id] of /** @type {[string, number][]} */ ([
        ['stranger', stranger],
        ['sub-account', sub],
      ])) {
        const c = client(id);
        const r = await c.read();
        assert.deepEqual([r.owned, r.missing_total], [false, 0], who);
        assert.equal((await c.write(NONE)).status, 404, who);
      }
      assert.equal((await owner.read()).missing_total, 4);
      await holdsSet(db, sub, '10497-1');
      await owner.write({ ...NONE, minifigs: LIST.minifigs }, '10497-1');
      const ofSub = await client(sub).read('10497-1');
      assert.deepEqual([ofSub.owned, ofSub.missing_total], [true, 1], 'written with the set, not its reader');
      assert.equal(await owner.count('10497-1'), 1);
    },
  );

  await t.test('the trash gives the list back with the set, one set or all of them', async () => {
    for (const path of [`/sets/${SN}`, '/everything']) {
      const ids =
        path === '/everything'
          ? (await testServices().collection.deleteEverythingOwn(main)).trash
          : (await owner.call('DELETE', `${path}?accounts=own`)).body.trash;
      const id = Array.isArray(ids) ? ids[0] : ids;
      assert.equal((await owner.read()).owned, false, `${path}: still there`);
      const left = await db.all('SELECT 1 FROM set_missing_parts WHERE user_id = $1', [main]);
      assert.equal(left.length, 0, `${path}: rows without a set`);
      assert.equal((await owner.call('POST', `/trash/${id}/restore`)).status, 200);
      assert.deepEqual(listOf(await owner.read()), LIST, path);
    }
  });

  await t.test('a moved set takes its list along; a target with its own list keeps that', async () => {
    const acquisitions = (
      await db.all('SELECT id FROM set_acquisitions WHERE user_id=$1 AND set_number=$2', [main, SN])
    ).map((/** @type {{ id: number }} */ a) => a.id);
    /** @param {number} from @param {number} to @param {number[]} ids */
    const move = (from, to, ids) =>
      owner.call('POST', `/sets/${SN}/move`, { from_user_id: from, to_user_id: to, acquisition_ids: ids });
    assert.equal((await move(main, sub, acquisitions)).status, 200);
    const r = await client(sub).read();
    assert.deepEqual([r.owned, r.missing_total], [true, 4]);
    await holdsSet(db, main, SN);
    await owner.write({ ...NONE, parts: [{ part_number: '3020', color_id: 15, quantity: 9 }] });
    const back = (await db.all('SELECT id FROM set_acquisitions WHERE user_id=$1 AND set_number=$2', [sub, SN])).map(
      (/** @type {{ id: number }} */ a) => a.id,
    );
    assert.equal((await move(sub, main, back)).status, 200);
    assert.equal((await owner.read()).missing_total, 9);
    await owner.write(LIST);
  });

  await t.test('a renumbered set keeps its list', async () => {
    await holdsSet(db, main, '40179-1');
    await owner.write(LIST, '40179-1');
    await db.transaction((/** @type {{ db: object }} */ tx) =>
      _req('src/inventory/repository/renumber.js').renumberHoldings(tx.db, main, '40179-1', '40180-1'),
    );
    assert.deepEqual(listOf(await owner.read('40180-1')), LIST);
    await db.run(`DELETE FROM set_acquisitions WHERE user_id = $1 AND set_number = '40180-1'`, [main]);
    await db.run(`DELETE FROM sets WHERE user_id = $1 AND set_number = '40180-1'`, [main]);
  });

  await t.test('an export brings the list back into an account without the set, not over an own one', async () => {
    const sets = require('../helpers/sources').areaPage('sets');
    const csv = await sets.setsAsCsv(main);
    const { rows } = await _req('src/sets/csvImport/csvImport.js').setCsvRows(csv, new Date());
    const row = rows.find((/** @type {{ sn: string }} */ r) => r.sn === SN);
    assert.equal(row.missing, '3001:4*2 3062b:0*1 fig-000123*1', csv);
    /** @param {string} missing */
    const acquire = missing =>
      testServices().sets.acquireSet({ requester: stranger, setNumber: SN, ifPresent: 'top_up', missing });
    await acquire(`${row.missing} broken 3003:x*2 *4`);
    const c = client(stranger);
    assert.deepEqual(listOf(await c.read()), LIST, 'and what cannot be read costs only itself');
    await acquire('3020:15*9');
    assert.deepEqual(listOf(await c.read()), LIST);
  });
});
