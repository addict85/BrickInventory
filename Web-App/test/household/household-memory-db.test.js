/**
 * The view is remembered — and forgotten immediately on every change.
 *
 * Counter-checks (run on 08.12.2026):
 * - memory() keeps the old store after a change (`g.state !== now && false`):
 *   step 3 red, the unlinked sub-account stays in the view.
 * - memory() never keeps a store (slot key per call): step 1 red, 21 queries instead of 1.
 * - processEvent().report() sends no NOTIFY: step 4 red, no signal within 3 s.
 *
 * @superuser
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const hh = {
  ..._req('src/household/rules.js'),
  ..._req('src/household/household.js'),
  ...require('../helpers/sources').testArea('household'),
};

const MAIN = 990501,
  SUB = 990502;

/** @type {string[]} */
const seen = [];
let count = false;
const oldQuery = db.pool.query.bind(db.pool);
db.pool.query = (text, ...rest) => {
  if (count) seen.push(String(typeof text === 'string' ? text : text?.text || '').replace(/\s+/g, ' '));
  return oldQuery(text, ...rest);
};
const linkQueries = () => seen.filter(q => /account_links/.test(q)).length;

async function cleanUp() {
  await db
    .run('DELETE FROM account_links WHERE main_user_id = ANY($1) OR sub_user_id = ANY($1)', [[MAIN, SUB]])
    .catch(() => {});
  await db.run('DELETE FROM users WHERE id = ANY($1)', [[MAIN, SUB]]).catch(() => {});
}

test('scope: remembered, and forgotten immediately on a change', async t => {
  try {
    await db.get('SELECT 1');
  } catch {
    return t.skip('no test database reachable');
  }

  /** @type {import('pg').Client | null} */
  let listener = null;
  try {
    await cleanUp();
    await db.run("INSERT INTO users (id, username, password_hash) VALUES ($1,'hh_haupt','x'), ($2,'hh_unter','x')", [
      MAIN,
      SUB,
    ]);
    await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1,$2)', [MAIN, SUB]);
    hh.reportHouseholdChange();

    // ── 1. Remembered: the second and every further call no longer asks ────
    seen.length = 0;
    count = true;
    const erst = await hh.householdOf(MAIN);
    const afterFirst = linkQueries();
    for (let i = 0; i < 20; i++) await hh.householdOf(MAIN);
    count = false;
    // Sub-accounts and main account come in one query (linksOf).
    assert.equal(afterFirst, 1, 'the first call should make the one query');
    assert.equal(
      linkQueries(),
      1,
      `21 calls resulted in ${linkQueries()} queries on account_links — expected 1 (only the first)`,
    );
    assert.deepEqual(erst.memberIds, [MAIN, SUB], 'the sub-account belongs in the view');

    // ── 2. The member list is a fresh list ─────────────────────────────────
    const a = await hh.householdOf(MAIN);
    a.memberIds.push(999999);
    const b = await hh.householdOf(MAIN);
    assert.deepEqual(b.memberIds, [MAIN, SUB], 'whoever touches the member list must not change the remembered state');

    // ── 3. After unlinking the view is small again immediately ─────────────
    // Via unlinkAccounts(), not via a DELETE by hand: exactly this path must
    // empty the memory, and only this way is it checked.
    await hh.unlinkAccounts(MAIN, SUB);
    const later = await hh.householdOf(MAIN);
    assert.deepEqual(
      later.memberIds,
      [MAIN],
      'after unlinkAccounts() the unlinked sub-account is still in the remembered view',
    );

    // ── 4. The signal goes out to the other cluster workers ────────────────
    // Without this NOTIFY every other worker would sit on its old state until
    // the deadline expires — the user unlinks and sees it one way or the
    // other depending on the worker.
    const own = await db.ownConnection();
    listener = own;
    await own.query(`LISTEN ${hh.HOUSEHOLD_CHANNEL}`);
    const arrived = new Promise((opened, ab) => {
      const clock = setTimeout(
        () =>
          ab(new Error(`no NOTIFY on channel "${hh.HOUSEHOLD_CHANNEL}" within 3 s — the other workers learn nothing`)),
        3000,
      );
      own.on('notification', m => {
        if (m.channel === hh.HOUSEHOLD_CHANNEL) {
          clearTimeout(clock);
          opened(m);
        }
      });
    });
    hh.reportHouseholdChange();
    const message = await arrived;
    assert.equal(message.channel, hh.HOUSEHOLD_CHANNEL);

    // ── COUNTER-CHECK ─────────────────────────────────────────────────────
    // Does the counter see the queries at all? After clearing, the
    // next call must make its query again — otherwise assertion 1 checks nothing.
    hh.reportHouseholdChange();
    seen.length = 0;
    count = true;
    await hh.householdOf(MAIN);
    count = false;
    assert.equal(
      linkQueries(),
      1,
      'Counter-check: after reportHouseholdChange() nothing was reread (or the counter does not count)',
    );
  } finally {
    db.pool.query = oldQuery;
    if (listener) await listener.end().catch(() => {});
    await cleanUp();
    await db.pool.end().catch(() => {});
  }
});
