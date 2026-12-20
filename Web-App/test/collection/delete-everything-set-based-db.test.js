/**
 * "Delete everything" works set-based: the number of statements does not grow with the collection, and
 * still every set, manual part and manual minifig gets its own trash entry with all its rows, which
 * restores on its own.
 *
 * Counter-checks (each alone):
 *   A  deleteEverythingOwn() back to one deleteSet()/deletePart() per item → red: “the statements do not
 *      grow with the collection”
 *   B  in TRASH_ALL.set the `set_acquisitions` key dropped from jsonb_build_object → red: “a restored set
 *      has its purchases back”
 *   C  DELETE_ALL.set runs `DELETE FROM sets` first (before parts and acquisitions) → red: “nothing of the
 *      account stays in the inventory” (its parts and purchases remain)
 *   D  the sets step after the manual parts (order teil, set, figur) → red: “one entry per item” (the
 *      manual part with a set number lands in two entries)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const inv = require('../helpers/inventory');
const pg = require(path.join(ROOT, 'node_modules', 'pg'));

const db = S.testData();
const NAMES = [`delall_small_${process.pid}`, `delall_large_${process.pid}`];

/** An account with `sets` sets (two purchases each), two manual parts and a manual minifig. @param {number} uid @param {number} sets @param {number} base */
async function collection(uid, sets, base) {
  for (let i = 0; i < sets; i++) {
    const sn = `${base + i}-1`;
    await inv.catalogSet(db, sn, { name: `Löschset ${i}` });
    await inv.holdsSet(db, uid, sn, 1, { price: 10 + i });
    await inv.record(db, uid, sn, 1, { price: 20 + i, addedAt: '2026-01-02T10:00:00Z', condition: 'U' });
  }
  await inv.holdsPart(db, uid, `${base}p`, { setNumber: `${base}-1`, quantity: 4, colorId: 5 });
  await inv.holdsMinifig(db, uid, `fig-${base}`, { setNumber: `${base}-1`, quantity: 1 });
  await inv.holdsPart(db, uid, `${base}m1`, { colorId: 1, quantity: 2, price: 0.5 });
  await inv.holdsPart(db, uid, `${base}m2`, { colorId: 2, quantity: 3 });
  await inv.holdsMinifig(db, uid, `fig-${base}m`, { quantity: 1, price: 4 });
}

/** Statements sent while `f` runs. @template T @param {() => Promise<T>} f */
async function counted(f) {
  const proto = pg.Client.prototype;
  const query = proto.query;
  let n = 0;
  proto.query = function (/** @type {any[]} */ ...a) {
    n++;
    return query.apply(this, a);
  };
  try {
    return { result: await f(), statements: n };
  } finally {
    proto.query = query;
  }
}

test('delete everything is set-based and keeps one entry per item', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
  const [small, large] = await Promise.all(
    NAMES.map(
      async n => (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [n])).id,
    ),
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[small, large]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await collection(small, 2, 81000);
  await collection(large, 20, 82000);
  const services = S.testServices();
  /** @param {number} uid */
  const deleteAll = uid => S.asAccount(uid, () => services.collection.deleteEverythingOwn(uid));

  const a = await counted(() => deleteAll(small));
  const b = await counted(() => deleteAll(large));

  await t.test('the statements do not grow with the collection', () => {
    assert.deepEqual([a.result.sets, a.result.parts, a.result.minifigs], [2, 2, 1]);
    assert.deepEqual([b.result.sets, b.result.parts, b.result.minifigs], [20, 2, 1]);
    assert.equal(b.statements, a.statements, 'the statements do not grow with the collection');
  });

  await t.test('nothing of the account stays in the inventory', async () => {
    for (const table of ['sets', 'parts', 'minifigs', 'set_acquisitions', 'part_acquisitions', 'minifig_acquisitions'])
      assert.equal(
        (await db.get(`SELECT COUNT(*)::int AS c FROM ${table} WHERE user_id = $1`, [large])).c,
        0,
        `nothing of the account stays in the inventory (${table})`,
      );
  });

  await t.test('one entry per item, with all its rows and its label', async () => {
    const entries = await db.all('SELECT id, type, number, color_id, label, rows FROM trash WHERE user_id = $1', [
      large,
    ]);
    assert.equal(entries.length, 23, 'one entry per item');
    assert.deepEqual([...b.result.trash].sort(), entries.map(e => e.id).sort());
    const first = entries.find(e => e.type === 'set' && e.number === '82000-1');
    assert.equal(first?.label, 'Löschset 0');
    assert.deepEqual(
      [first.rows.sets.length, first.rows.parts.length, first.rows.minifigs.length, first.rows.set_acquisitions.length],
      [1, 1, 1, 2],
    );
    const part = entries.find(e => e.type === 'teil' && e.number === '82000m1');
    assert.equal(part?.color_id, 1);
    assert.equal(part.rows.parts.length, 1);
    assert.equal(part.rows.part_acquisitions[0].quantity, 2);
    const fig = entries.find(e => e.type === 'figur' && e.number === 'fig-82000m');
    assert.equal(fig?.rows.minifig_acquisitions.length, 1);
  });

  await t.test('each entry restores on its own', async () => {
    const id = async (/** @type {string} */ type, /** @type {string} */ number) =>
      (await db.get('SELECT id FROM trash WHERE user_id = $1 AND type = $2 AND number = $3', [large, type, number])).id;
    await S.asAccount(large, async () =>
      services.inventoryTrash.restore({ writer: large }, await id('set', '82003-1')),
    );
    const prices = await db.all(
      'SELECT purchase_price FROM set_acquisitions WHERE user_id = $1 AND set_number = $2 ORDER BY purchase_price',
      [large, '82003-1'],
    );
    assert.deepEqual(
      prices.map(r => Number(r.purchase_price)),
      [13, 23],
      'a restored set has its purchases back',
    );
    await S.asAccount(large, async () =>
      services.inventoryTrash.restore({ writer: large }, await id('teil', '82000m2')),
    );
    assert.equal(
      (await db.get(`SELECT COUNT(*)::int AS c FROM parts WHERE user_id = $1 AND source = 'manual'`, [large])).c,
      1,
    );
    assert.equal((await db.get('SELECT COUNT(*)::int AS c FROM sets WHERE user_id = $1', [large])).c, 1);
  });
});
