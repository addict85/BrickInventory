/**
 * What goes into the trash comes back whole, and what the trash still holds is not thrown away: uploaded
 * instructions with their file, an item whose storage location was deleted meanwhile, an item recorded while
 * everything else is being deleted, and entries beyond the first page.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  inventoryRows() reads no instructions → red: “an uploaded instruction comes back with its set”
 *   B  writeBack() writes the stored storage_id back unchecked → red: “a set whose storage location is gone”
 *   C  upload_file_used() looks only at the instructions → red: “an uploaded instruction comes back with its set”
 *      (deleting the other reference takes the file along)
 *   D  purged() removes no file → red: “the file goes with the last entry that holds it”
 *   E  DELETE_ALL.set deletes by account instead of by entry → red: “a set recorded during 'delete everything'”
 *   F  listTrash() gives no total → red: “the list says how many there are and pages to the last one”
 *   G  upload_bytes_own() without the trash → red: “the file in the trash still counts for the quota”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');
const { DATA_DIR } = _req('src/infra/appPaths.js');
const { hashPasswordImmediately } = _req('src/account/credentials/passwordHash.js');
const db = S.testData();
const PASSWORD = 'Papierkorb-Probe-77';

test('the trash is complete', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `trash_complete_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get('INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id', [
      NAME,
      hashPasswordImmediately(PASSWORD),
    ])
  ).id;
  const dir = path.join(DATA_DIR, 'uploads', String(uid));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  t.after(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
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
  /** @param {string} sn */
  const owned = async sn => {
    await inv.catalogSet(db, sn, { name: `Set ${sn}` });
    await inv.holdsSet(db, uid, sn, 1, { price: 10 });
  };
  /** An uploaded instruction; a second row for the same file stands for a set moved in the household.
   * @param {string} sn @param {string} file */
  const instruction = async (sn, file) => {
    fs.writeFileSync(path.join(dir, file), '%PDF-1.4');
    const at = `/data/uploads/${uid}/${file}`;
    await db.run(
      `INSERT INTO instructions (user_id, set_number, url, description, local_path, file_bytes)
       VALUES ($1, $2, $3, 'Meine Anleitung', $3, 8)`,
      [uid, sn, at],
    );
  };
  /** @param {string} sn */
  const instructions = sn =>
    db.all('SELECT description, local_path, file_bytes FROM instructions WHERE user_id = $1 AND set_number = $2', [
      uid,
      sn,
    ]);
  const usedBytes = async () => Number((await db.get('SELECT upload_bytes_own($1) AS n', [uid])).n);

  await t.test('an uploaded instruction comes back with its set', async () => {
    await owned('91002-1');
    await owned('91012-1');
    await instruction('91002-1', 'own.pdf');
    await instruction('91012-1', 'own.pdf');
    const before = await instructions('91002-1');
    const del = await call('DELETE', '/sets/91002-1');
    assert.equal(del.status, 200);
    const other = await db.get('SELECT id FROM instructions WHERE user_id = $1 AND set_number = $2', [uid, '91012-1']);
    assert.equal((await call('DELETE', `/sets/91012-1/instructions/${other.id}`)).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'own.pdf')), 'the entry still holds the file');
    assert.equal((await call('POST', `/trash/${del.body.trash[0]}/restore`)).status, 200);
    assert.deepEqual(await instructions('91002-1'), before);
  });

  await t.test('the file in the trash still counts for the quota', async () => {
    const before = await usedBytes();
    assert.equal(before, 8);
    const del = await call('DELETE', '/sets/91002-1');
    assert.equal(await usedBytes(), 8);
    assert.equal(Number((await db.get('SELECT upload_bytes_total() AS n')).n) >= 8, true);
    assert.equal((await call('POST', `/trash/${del.body.trash[0]}/restore`)).status, 200);
  });

  await t.test('the file goes with the last entry that holds it', async () => {
    await instruction('91012-1', 'own.pdf');
    const first = await call('DELETE', '/sets/91002-1');
    const second = await call('DELETE', '/sets/91012-1');
    assert.equal((await call('DELETE', `/trash/${first.body.trash[0]}`, { password: PASSWORD })).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'own.pdf')), 'the other entry still holds it');
    assert.equal((await call('DELETE', `/trash/${second.body.trash[0]}`, { password: PASSWORD })).status, 200);
    assert.equal(fs.existsSync(path.join(dir, 'own.pdf')), false);
    assert.equal(await usedBytes(), 0);
  });

  await t.test('a set whose storage location is gone comes back without one', async () => {
    await owned('91001-1');
    assert.equal((await call('PUT', '/sets/91001-1/storage', { storage: 'Kiste 1' })).status, 200);
    const place = (await db.get('SELECT id FROM storage_locations WHERE user_id = $1', [uid])).id;
    const del = await call('DELETE', '/sets/91001-1');
    assert.equal((await call('DELETE', `/storage/locations/${place}`)).status, 200);
    const back = await call('POST', `/trash/${del.body.trash[0]}/restore`);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const row = await db.get('SELECT storage_id FROM sets WHERE user_id = $1 AND set_number = $2', [uid, '91001-1']);
    assert.equal(row.storage_id, null);
  });

  await t.test("a set recorded during 'delete everything' stays", async () => {
    await instruction('91001-1', 'all.pdf');
    const services = S.testServices();
    const late = '91099-1';
    await inv.catalogSet(db, late, { name: 'Late' });
    // The other client commits its set once the deletion has locked what it found.
    await db.pool.query(`CREATE OR REPLACE FUNCTION trash_complete_late() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.user_id = ${uid} AND NEW.number = '91001-1' THEN
        INSERT INTO sets (user_id, set_number) VALUES (${uid}, '${late}') ON CONFLICT DO NOTHING;
      END IF; RETURN NEW; END $$`);
    await db.pool.query(
      'CREATE TRIGGER trash_complete_late BEFORE INSERT ON trash FOR EACH ROW EXECUTE FUNCTION trash_complete_late()',
    );
    try {
      await S.asAccount(uid, () => services.collection.deleteEverythingOwn(uid));
    } finally {
      await db.pool.query('DROP TRIGGER trash_complete_late ON trash');
      await db.pool.query('DROP FUNCTION trash_complete_late()');
    }
    const left = await db.all('SELECT set_number FROM sets WHERE user_id = $1', [uid]);
    assert.deepEqual(
      left.map((/** @type {{ set_number: string }} */ r) => r.set_number),
      [late],
    );
    const entry = await db.get(`SELECT id, files FROM trash WHERE user_id = $1 AND number = '91001-1'`, [uid]);
    assert.deepEqual(entry.files, [{ path: `/data/uploads/${uid}/all.pdf`, bytes: 8 }]);
    assert.equal((await call('POST', `/trash/${entry.id}/restore`)).status, 200);
    assert.equal((await instructions('91001-1')).length, 1);
  });

  await t.test('the list says how many there are and pages to the last one', async () => {
    await db.run('DELETE FROM trash WHERE user_id = $1', [uid]);
    await db.run(
      `INSERT INTO trash (user_id, type, number, label, rows)
       SELECT $1, 'set', '7' || g || '-1', CASE WHEN g = 620 THEN 'Burg_100%' ELSE 'x' END, '{}'::jsonb
         FROM generate_series(1, 700) g`,
      [uid],
    );
    const old = await call('GET', '/trash');
    assert.equal(old.body.entries.length, 500, 'older callers get what they got');
    assert.equal(old.body.total, 700);
    assert.equal('next_cursor' in old.body, false);

    const seen = new Set();
    let cursor = '';
    for (let pages = 0; pages < 10; pages++) {
      const r = await call('GET', `/trash?page_size=300&cursor=${encodeURIComponent(cursor)}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.total, 700);
      for (const e of r.body.entries) seen.add(e.id);
      if (!r.body.next_cursor) break;
      cursor = r.body.next_cursor;
    }
    assert.equal(seen.size, 700);

    const found = await call('GET', `/trash?search=${encodeURIComponent('burg_100%')}`);
    assert.deepEqual([found.body.total, found.body.entries[0].number], [1, '7620-1']);
  });
});
