/**
 * The STOCK of storage locations — against a real database.
 *
 * Counter-check: renameStorage() (src/inventory/storageLocation.ts) no longer writes the name → red “renaming takes the assignments along”.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');
const { holdsSet } = require('./helpers/inventory');
const db = testData();

const U = {};

async function seed() {
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const client = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(client);
  } finally {
    client.release();
  }
  for (const name of ['grandparent', 'grandchild']) {
    await db.run(`INSERT INTO users (username, password_hash) VALUES ($1,'x')`, [name]);
    U[name] = (await db.get('SELECT id FROM users WHERE username=$1', [name])).id;
  }
}

async function dbReachable() {
  try {
    await db.get('SELECT 1 AS ok');
    return true;
  } catch {
    return false;
  }
}

test('storage location stock against a real database', { concurrency: 1 }, async t => {
  if (!(await dbReachable())) {
    await db.pool.end().catch(() => {});
    noDb(t);
    return;
  }
  await seed();
  const L = {
    ..._req('src/inventory/storageLocation.js'),
    ...require('./helpers/sources').testArea('inventory').locationService,
  };

  await t.test('create, and creating the same twice is no second entry', async () => {
    const a = await L.createStorage(U.grandparent, 'Regal A');
    assert.equal(a.was_new, true);
    assert.equal(a.location.name, 'Regal A');

    // Upper/lower case does NOT decide: „Regal A" and „regal a" are
    // the same shelf. Two entries for it would be a trap in the
    // selection list, not a choice.
    const b = await L.createStorage(U.grandparent, 'regal a');
    assert.equal(b.was_new, false, '„regal a“ was created as a second location');
    assert.equal(b.location.id, a.location.id);
    // And the original name stays — the first spelling wins.
    assert.equal(b.location.name, 'Regal A');
  });

  await t.test('empty and too long are rejected, not bent into shape', async () => {
    for (const raw of ['', '   ', null, undefined]) {
      await assert.rejects(
        () => L.createStorage(U.grandparent, raw),
        (/** @type {any} */ e) => String(e.code) === 'storage_empty',
        `${JSON.stringify(raw)} was accepted`,
      );
    }
    await assert.rejects(
      () => L.createStorage(U.grandparent, 'x'.repeat(61)),
      (/** @type {any} */ e) => String(e.code) === 'storage_too_long',
    );
    // Exactly on the limit is allowed — otherwise the number in the
    // error message („höchstens 60") would be a lie.
    const rand = await L.createStorage(U.grandparent, 'y'.repeat(60));
    assert.equal(rand.was_new, true);
    await db.run('DELETE FROM storage_locations WHERE id = $1', [rand.location.id]);
  });

  await t.test('every account has its own stock', async () => {
    // A storage location is a shelf in a flat. The grandfather has other
    // shelves than the grandchild, even if he may see the grandchild's sets.
    await L.createStorage(U.grandchild, 'Kinderzimmer');
    assert.deepEqual(
      (await L.locationsOf([U.grandparent])).map(o => o.name),
      ['Regal A'],
    );
    assert.deepEqual(
      (await L.locationsOf([U.grandchild])).map(o => o.name),
      ['Kinderzimmer'],
    );
    // And the grandfather can query both lists together — exactly that is what
    // the selection field does for a set that belongs to both.
    assert.deepEqual(
      (await L.locationsOf([U.grandparent, U.grandchild])).map(o => o.name),
      ['Kinderzimmer', 'Regal A'],
      'sorted without regard to upper/lower case',
    );
  });

  await t.test('a new place on the SET lands in the stock', async () => {
    // The owner's „man kann auch gleich neue Auswahlwerte erfassen". Without that
    // the place would stand on the set but be missing in the list it is supposed
    // to be chosen from next time.
    await holdsSet(db, U.grandchild, '10179-1', 1);
    assert.equal(await L.setLocation('set', [U.grandchild], ['10179-1'], 'Unterm Bett'), 1);
    assert.ok(
      (await L.locationsOf([U.grandchild])).some(o => o.name === 'Unterm Bett'),
      'The freshly typed location is missing in the stock',
    );
  });

  await t.test('a place that hits no row leaves no entry', async () => {
    // No write permission, wrong set number: then nothing should remain in the
    // stock either. Otherwise the list would collect names from failed attempts.
    const prior = (await L.locationsOf([U.grandparent])).length;
    assert.equal(await L.setLocation('set', [U.grandparent], ['99999-1'], 'Geisterkiste'), 0);
    assert.equal((await L.locationsOf([U.grandparent])).length, prior, 'A failed attempt left a location in the stock');
  });

  await t.test('renaming takes the assignments along', async () => {
    const location = (await L.locationsOf([U.grandchild])).find(o => o.name === 'Unterm Bett');
    await L.renameStorage(U.grandchild, location.id, 'Kiste 3');
    // The statement is the same as before, the path there a different one: until
    // migration 0031 benenneOrtUm() wrote the new name into three tables,
    // and exactly that could miss a spelling. Now the row carries
    // an ID, there is nothing to rewrite — the check stays
    // nevertheless, because it checks the RESULT and not the path.
    const atSet = await db.get(
      `SELECT l.name AS storage FROM sets t
         LEFT JOIN storage_locations l ON l.id = t.storage_id
        WHERE t.set_number = $1`,
      ['10179-1'],
    );
    assert.equal(atSet.storage, 'Kiste 3', 'The set is still in the old location — the rename was a loss');
    assert.ok((await L.locationsOf([U.grandchild])).some(o => o.name === 'Kiste 3'));
  });

  await t.test('renaming to a taken name is rejected', async () => {
    const location = (await L.locationsOf([U.grandchild])).find(o => o.name === 'Kiste 3');
    await assert.rejects(
      () => L.renameStorage(U.grandchild, location.id, 'kinderzimmer'),
      (/** @type {any} */ e) => String(e.code) === 'storage_duplicate',
      'Two locations with the same name would be a trap in the selection list',
    );
    // Its own name onto itself is fine, on the other hand — otherwise
    // „Kiste 3" could not be corrected to „KISTE 3".
    await L.renameStorage(U.grandchild, location.id, 'KISTE 3');
    assert.ok((await L.locationsOf([U.grandchild])).some(o => o.name === 'KISTE 3'));
  });

  await t.test('a foreign account cannot rename anything', async () => {
    const location = (await L.locationsOf([U.grandchild])).find(o => o.name === 'KISTE 3');
    await assert.rejects(
      () => L.renameStorage(U.grandparent, location.id, 'Opas Keller'),
      (/** @type {any} */ e) => String(e.code) === 'storage_unknown',
    );
    await assert.rejects(
      () => L.deleteStorage(U.grandparent, location.id),
      (/** @type {any} */ e) => String(e.code) === 'storage_unknown',
    );
  });

  await t.test('deleting only works for an empty place', async () => {
    const occupied = (await L.locationsOf([U.grandchild])).find(o => o.name === 'KISTE 3');
    await assert.rejects(
      () => L.deleteStorage(U.grandchild, occupied.id),
      (/** @type {any} */ e) => String(e.code) === 'storage_in_use',
      'An occupied location could be deleted — the assignment would be gone with no way back',
    );

    const empty = (await L.locationsOf([U.grandchild])).find(o => o.name === 'Kinderzimmer');
    await L.deleteStorage(U.grandchild, empty.id);
    assert.ok(!(await L.locationsOf([U.grandchild])).some(o => o.name === 'Kinderzimmer'));

    // And after clearing it out the occupied one goes too.
    await db.run('UPDATE sets SET storage_id = NULL WHERE set_number = $1', ['10179-1']);
    await L.deleteStorage(U.grandchild, occupied.id);
    assert.deepEqual(await L.locationsOf([U.grandchild]), []);
  });

  await t.test('an assignment without a place in the stock is no longer possible', async () => {
    // What stood here before, and why it is gone
    const free = (await db.get('SELECT COALESCE(MAX(id),0) + 1000 AS free FROM storage_locations')).free;
    await assert.rejects(
      () => db.run('UPDATE sets SET storage_id = $1 WHERE set_number = $2', [free, '10179-1']),
      (/** @type {any} */ e) => /foreign key|verletzt|violates/i.test(String(e?.message || e)),
      'A set could be put in a location that does not exist in the stock',
    );
  });

  await db.pool.end().catch(() => {});
});
