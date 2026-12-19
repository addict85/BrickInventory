/**
 * “Delete all my sets" deletes MY sets — not those of the household.
 *
 * The step-up itself is tested in test/login/mass-deletion-step-up-db.test.js; here the
 * request carries the password as the browser sends it after the dialog.
 * Counter-checks (22.11.2026, each alone):
 *   A  deleteSetFor ignores the account selection (chosen = writable) → red “accounts can only narrow …”
 *      (own deletes the sub-account's set too). Without the cut against writeScope it stays green: no
 *      view reaches beyond the write scope today (household-db), the cut only guards that.
 *   B  deleteEverythingOwn() deletes the sets in writeScope(uid) instead of [uid] → red “delete everything …”
 *   C  (18.12.2026) the k.transact() around deleteEverythingOwn() removed (each item in its own
 *      transaction again) → red: “a failure on the last item leaves the whole collection in place” (the
 *      set and the part are gone, two trash entries remain)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL (content is emptied!).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsMinifig, holdsSet, holdsPart } = require('../helpers/inventory');
const db = testData();
test.after(() => db.pool.end().catch(() => {}));

async function reachable() {
  try {
    await db.get('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

test('delete everything does not touch the linked accounts', async t => {
  if (!(await reachable())) {
    noDb(t);
    return;
  }
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchemaOnce();
  // And the MIGRATIONS, not only the schema
  {
    const mc = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(mc);
    } finally {
      mc.release();
    }
  }
  // As db-grants after the migration service: db/base.sql carries no grants.
  require('../helpers/app-role').grantsAsInProduction();

  const PASS = 'eigenes-Passwort-1';
  await db.run(`INSERT INTO users (username, password_hash) VALUES ('haupt', $1), ('kind','x')`, [
    require(path.join(ROOT, 'node_modules', 'bcryptjs')).hashSync(PASS, 4),
  ]);
  const main = (await db.get(`SELECT id FROM users WHERE username='haupt'`)).id;
  const kind = (await db.get(`SELECT id FROM users WHERE username='kind'`)).id;
  await db.run(`INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1,$2)`, [main, kind]);

  // BOTH own 75192-1 — that is the case that a check for
  // “foreign set numbers stay" alone does not catch.
  await holdsSet(db, main, '75192-1', 1);
  await holdsSet(db, kind, '75192-1', 1);
  await holdsSet(db, kind, '21318-1', 1);
  await holdsPart(db, kind, '3001', { setNumber: '21318-1', quantity: 10, colorId: 4 });
  await holdsMinifig(db, kind, 'fig1', { setNumber: '21318-1', quantity: 1 });
  // Manual elements on both sides: the child's must stay.
  await holdsPart(db, kind, '3003', { colorId: 1, quantity: 2 });
  await holdsMinifig(db, kind, 'fig2', { quantity: 1 });
  await holdsPart(db, main, '3004', { colorId: 1, quantity: 2 });

  const { base } = testServer(_req, { session: { userId: main, username: 'haupt' }, t });
  /** @param {string} path @param {{ password: string; }} body */
  const hole = async (path, method = 'GET', body) =>
    (
      await fetch(base + path, {
        method: method,
        ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
    ).json();

  // As public/js/views/profile/settings.js (btn-dall) sends it after the step-up dialog.
  const r = await hole('/api/v2/inventory', 'DELETE', { password: PASS });
  assert.equal(r.success, true, JSON.stringify(r));
  assert.deepEqual([r.sets, r.parts, r.minifigs], [1, 1, 0], 'Only the own account is counted');

  const mine = await db.all(`SELECT set_number FROM sets WHERE user_id=$1`, [main]);
  assert.deepEqual(mine, [], 'The own sets must be gone');

  const seine = await db.all(`SELECT set_number FROM sets WHERE user_id=$1 ORDER BY set_number`, [kind]);
  assert.deepEqual(
    seine.map(r => r.set_number),
    ['21318-1', '75192-1'],
    'The linked account keeps ALL its sets — including the shared number',
  );
  const parts = await db.get(`SELECT COUNT(*)::int c FROM parts WHERE user_id=$1`, [kind]);
  const minifigs = await db.get(`SELECT COUNT(*)::int c FROM minifigs WHERE user_id=$1`, [kind]);
  assert.equal(parts.c, 2, 'Parts of the linked account stay (from the set and manual)');
  assert.equal(minifigs.c, 2, 'Minifigs of the linked account stay (from the set and manual)');
  const myParts = await db.get(`SELECT COUNT(*)::int c FROM parts WHERE user_id=$1`, [main]);
  assert.equal(myParts.c, 0, 'The own manual part must be gone');
});

test('accounts can only narrow the delete scope, never widen it', async t => {
  // Runs after the test above on the same schema: haupt → kind is linked.
  if (!(await reachable())) {
    noDb(t);
    return;
  }
  /** @param {string} n */
  const id = async n => (await db.get('SELECT id FROM users WHERE username = $1', [n])).id;
  const [main, kind] = [await id('haupt'), await id('kind')];
  for (const u of [main, kind]) await holdsSet(db, u, '10001-1', 1);
  const owners = async () =>
    (await db.all(`SELECT user_id FROM sets WHERE set_number = '10001-1' ORDER BY user_id`)).map(r => r.user_id);
  /** @param {number} who @param {string} q */
  const del = async (who, q) => {
    const { base, srv } = testServer(_req, { session: { userId: who, username: String(who) } });
    try {
      return await fetch(`${base}/api/v2/sets/10001-1${q}`, { method: 'DELETE' }).then(r => r.json());
    } finally {
      srv.close();
    }
  };
  // The sub-account sees the main account's set, but may not write there.
  await del(kind, '?accounts=all');
  assert.deepEqual(await owners(), [main], 'the view widened the delete into the main account');
  await holdsSet(db, kind, '10001-1', 1);
  await del(main, '?accounts=own');
  assert.deepEqual(await owners(), [kind], 'own narrows to the own account');
});

test('a failure on the last item leaves the whole collection in place', async t => {
  // Runs after the tests above on the same schema. A trigger makes the last delete (minifigures come
  // after sets and parts) fail, as a deadline or a lost connection would halfway through.
  if (!(await reachable())) {
    noDb(t);
    return;
  }
  const main = (await db.get(`SELECT id FROM users WHERE username = 'haupt'`)).id;
  await holdsSet(db, main, '30001-1', 1);
  await holdsPart(db, main, '3005', { colorId: 1, quantity: 3 });
  await holdsMinifig(db, main, 'fig-broken', { quantity: 1 });
  await db.run(`CREATE FUNCTION test_refuse_fig() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'refused in the test'; END $$`);
  await db.run(`CREATE TRIGGER test_refuse_fig BEFORE DELETE ON minifigs FOR EACH ROW
    WHEN (OLD.fig_number = 'fig-broken') EXECUTE FUNCTION test_refuse_fig()`);
  t.after(async () => {
    await db.run('DROP TRIGGER IF EXISTS test_refuse_fig ON minifigs');
    await db.run('DROP FUNCTION IF EXISTS test_refuse_fig()');
  });
  const trashBefore = (await db.get('SELECT COUNT(*)::int c FROM trash WHERE user_id = $1', [main])).c;

  const { base } = testServer(_req, { session: { userId: main, username: 'haupt' }, t });
  const r = await fetch(`${base}/api/v2/inventory`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'eigenes-Passwort-1' }),
  }).then(x => x.json());
  assert.notEqual(r.success, true, JSON.stringify(r));

  /** @param {string} table */
  const count = async table => (await db.get(`SELECT COUNT(*)::int c FROM ${table} WHERE user_id = $1`, [main])).c;
  assert.equal(await count('sets'), 1, 'the set was deleted although the whole run failed');
  assert.equal(await count('parts'), 1, 'the part was deleted although the whole run failed');
  assert.equal(await count('minifigs'), 1);
  assert.equal(await count('trash'), trashBefore, 'trash entries of a failed run remain');
});
