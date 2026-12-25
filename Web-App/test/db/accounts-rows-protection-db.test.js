/**
 * In users the runtime role sees only the own account, the directly linked ones and the
 * separated ones named by the household view, and in account_links only links with the
 * own account; addresses and links are read only by the system role (migration 0121). The app's
 * paths that need foreign names (check invitation, household view) keep working.
 *
 * Counter-checks (measured 16.11.2026, each alone):
 *   A  in 0121 the policy on users replaced by `USING (true)` → red: “injected SQL only sees the own account and household” (all four accounts visible)
 *   B  in 0121 the policy `lesen` on account_links unchanged (USING true) → red: the same
 *      check (the foreign link is visible)
 *   C  in 0121 the REVOKE of the address columns deleted → red: “… not addresses, not even the own one; names only on the own account”
 *   D  in src/household/household.ts checkInvitation back with repo.accountName (runtime role)
 *      → red: “whoever is invited learns the name …” (the identifier instead of the name)
 *   E  in 0121 household_former_links deleted from the policy → red: “the household view
 *      names sub-accounts and separated …” (former_links empty)
 *   F  (08.12.2026) in 0280 row_security_account() back on current_setting('app.account') → red:
 *      “… and the web runtime role only with the session …” (set_config opens main's household)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = S.testData();
const { asRequest } = _req('src/infra/accountContext.js');

test('accounts only in the own household', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const P = process.pid;
  const names = ['haupt', 'unter', 'fremd', 'frueher', 'fremdunter'].map(n => `kz_${n}_${P}`);
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, email, password_hash, is_active, email_verified)
           VALUES ($1, $1 || '@beispiel.de', 'x', true, true) RETURNING id`,
          [n],
        )
      ).id,
    );
  const [main, sub, foreign, earlier, foreignSub] = ids;
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2), ($3, $4)', [
    main,
    sub,
    foreign,
    foreignSub,
  ]);
  await db.run('INSERT INTO household_former_links (main_user_id, sub_user_id) VALUES ($1, $2)', [main, earlier]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const access = S.testAccess();
  /** @template T @param {number} uid @param {() => T} f */
  const as = (uid, f) => asRequest({ session: { userId: uid } }, f);

  await t.test('injected SQL only sees the own account and household', async () => {
    /** @param {number} uid */
    const view = async uid => ({
      accounts: (await as(uid, () => access.all('SELECT id FROM users WHERE id = ANY($1) ORDER BY id', [ids]))).map(
        (/** @type {{ id: unknown }} */ row) => row.id,
      ),
      links: (
        await as(uid, () =>
          access.all('SELECT main_user_id AS m FROM account_links WHERE main_user_id = ANY($1) ORDER BY 1', [ids]),
        )
      ).map((/** @type {{ m: unknown }} */ row) => row.m),
    });
    assert.deepEqual(await view(main), { accounts: [main, sub, earlier], links: [main] });
    assert.deepEqual(await view(sub), { accounts: [main, sub], links: [main] });
    assert.deepEqual(await view(foreign), { accounts: [foreign, foreignSub], links: [foreign] });
  });

  await t.test('… and the web runtime role only with the session of the account', async () => {
    const { Client } = require('pg');
    const sid = `kz-sitzung-${P}`;
    await db.run(
      `INSERT INTO user_sessions (sid, sess, expire)
       VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 hour')`,
      [sid, JSON.stringify({ userId: main })],
    );
    const c = new Client({ connectionString: process.env.TEST_DB_WEB_URL || process.env.DATABASE_URL });
    await c.connect();
    try {
      const accounts = async () =>
        (await c.query('SELECT id FROM users WHERE id = ANY($1) ORDER BY id', [ids])).rows.map(row => row.id);
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.account', $1, true)`, [String(main)]);
      assert.deepEqual(await accounts(), [], 'set_config opens nothing');
      await c.query('SELECT prove_account($1)', [sid]);
      assert.deepEqual(await accounts(), [main, sub, earlier]);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });

  await t.test('… not addresses, not even the own one; names only on the own account', async () => {
    await assert.rejects(
      as(main, () => access.get('SELECT email FROM users WHERE id = $1', [main])),
      /permission denied/,
    );
    await as(main, () => access.run('UPDATE users SET first_name = $2 WHERE id = ANY($1)', [[main, sub], 'Neu']));
    const firstNames = await db.all('SELECT id, first_name FROM users WHERE id = ANY($1) ORDER BY id', [[main, sub]]);
    assert.deepEqual(
      firstNames.map(row => row.first_name),
      ['Neu', null],
    );
  });

  await t.test('whoever is invited learns the name of the inviter', async () => {
    const household = { ..._req('src/household/household.js'), ...S.testArea('household') };
    const { code } = await S.asAccount(foreign, () => household.createInvitation(foreign));
    const { base } = testServer(_req, { session: { userId: main, username: names[0] }, t });
    const r = await fetch(`${base}/api/v2/settings/household/redeem/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const body = await r.json();
    assert.deepEqual([r.status, body.inviter?.username], [200, names[2]], JSON.stringify(body));
  });

  await t.test('the household view names sub-accounts and separated accounts by name', async () => {
    const { base } = testServer(_req, { session: { userId: main, username: names[0] }, t });
    const body = await (await fetch(`${base}/api/v2/settings/household`)).json();
    assert.deepEqual(
      [
        body.sub_accounts?.map((/** @type {{ username: unknown }} */ k) => k.username),
        body.former_links?.map((/** @type {{ username: unknown }} */ k) => k.username),
      ],
      [[names[1]], [names[3]]],
      JSON.stringify(body),
    );
  });
});
