/**
 * The database proves the account itself (migration 0150): the web runtime role sees account rows
 * only for an account whose session id or token the transaction shows (prove_account); naming an
 * account without its secret (assert_account) is for the jobs role alone. set_config('app.account')
 * opens nothing, a temporary table of the same name proves nothing.
 *
 * Counter-checks (measured 08.12.2026, each alone, then reverted):
 *   A  in 0150 row_security_account() back to `NULLIF(current_setting('app.account', true), '')::integer`
 *      → red: “set_config(app.account) opens nothing …” and five more (the proof no longer counts)
 *   B  in 0150 prove_account() without the comparison of the session version → red: “a wrong,
 *      expired or revoked secret …” (the revoked session proves main)
 *   C  in 0150 the owner check deleted from row_security_account() → red: “a temporary table of the
 *      same name …” (it reads the forged table: permission denied instead of no account)
 *   D  in postgres/app-role.sh assert_account also granted to the runtime role → red: “only the jobs
 *      role …”, “jobs for an account …” and the start check (the web role may name an account)
 *   E  in db/transaction.ts contextProof() names the account (assert) for requests too → red: “a real
 *      request …” (the web role gets permission denied instead of the proof)
 *   F  in src/jobQueue/service.ts runAsJobAccount() as asWebRequest → red: “jobs for an account …”
 *      (no secret: not signed in)
 *   G  in startup/database.ts checkAccountProof() without the branch for the web process → red:
 *      “the start refuses …” (the jobs role starts as web process)
 *   H  (11.12.2026) in 0154 prove_account() without the `sitzungsVersion` branch → red: “a wrong, expired
 *      or revoked secret …” (session of the old version proves nothing)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip, missingPrecondition } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = S.testData();
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));
const { asWebRequest } = _req('src/infra/accountContext.js');
const { createDb, dbConfigFromEnvironment } = _req('db/database.js');
const { checkAccountProof } = _req('startup/database.js');
const deviceToken = _req('src/account/deviceAuth/deviceToken.js');

/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const secret = () => crypto.randomBytes(24).toString('base64url');

test('the database proves the account itself', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const WEB_URL = process.env.TEST_DB_WEB_URL;
  if (!WEB_URL || WEB_URL === process.env.TEST_DB_SU_URL)
    return missingPrecondition(t, 'die Rollen sind nur unter npm test getrennt');
  const P = process.pid;
  const names = ['haupt', 'unter', 'fremd', 'gesperrt'].map(n => `nw_${n}_${P}`);
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push((await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [n])).id);
  const [main, sub, foreign, locked] = ids;
  await db.run('UPDATE users SET is_active = false WHERE id = $1', [locked]);
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [main, sub]);
  const sets = { [main]: '10001-1', [sub]: '10002-1', [foreign]: '10003-1', [locked]: '10004-1' };
  for (const [uid, sn] of Object.entries(sets))
    await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [Number(uid), sn]);
  /** A session row as the store writes it; the table holds the hash only.
   * @param {number} uid
   * @param {{ legacy?: boolean, version?: number, seconds?: number }} [o]
   */
  const session = async (uid, o = {}) => {
    const plain = secret();
    await db.run(
      `INSERT INTO user_sessions (sid, sess, expire) VALUES ($1, $2, now() + ($3 || ' seconds')::interval)`,
      [
        sha(plain),
        JSON.stringify({ cookie: {}, userId: uid, [o.legacy ? 'sitzungsVersion' : 'sessionVersion']: o.version ?? 0 }),
        o.seconds ?? 3600,
      ],
    );
    return plain;
  };
  const mainSession = await session(main);
  const token = await deviceToken.createToken(main, 'Nachweis', false, null, { scope: 'app' });
  const webAccess = createDb({
    ...dbConfigFromEnvironment(S.currentConfig()),
    connection: { connectionString: WEB_URL },
    system: null,
  });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await webAccess.pool.end().catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /**
   * @template T
   * @param {string | undefined} url
   * @param {(c: import('pg').Client) => Promise<T>} fn
   */
  const as = async (url, fn) => {
    const c = new Client({ connectionString: url });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };
  /** Whose sets a connection sees, inside a transaction that is rolled back.
   * @param {import('pg').Client} c
   */
  const owners = async c =>
    (await c.query('SELECT DISTINCT user_id FROM sets WHERE user_id = ANY($1) ORDER BY 1', [ids])).rows.map(
      (/** @type {{ user_id: unknown }} */ row) => row.user_id,
    );
  /** @template T @param {import('pg').Client} c @param {() => Promise<T>} fn */
  const inTx = async (c, fn) => {
    await c.query('BEGIN');
    try {
      return await fn();
    } finally {
      await c.query('ROLLBACK');
    }
  };
  /** @param {string} s
   * @param {import('pg').Client} c
   */
  const prove = (c, s) =>
    inTx(c, async () => ({
      account: (await c.query('SELECT prove_account($1) AS a', [s])).rows[0].a,
      sees: await owners(c),
    }));

  await t.test('set_config(app.account) opens nothing for the web runtime role', () =>
    as(WEB_URL, (/** @type {import('pg').Client} */ c) =>
      inTx(c, async () => {
        await c.query(`SELECT set_config('app.account', $1, true)`, [String(main)]);
        assert.deepEqual(await owners(c), []);
        assert.equal((await c.query('SELECT row_security_account() AS a')).rows[0].a, null);
        await assert.rejects(
          c.query(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10009-1')`, [main]),
          /row-level security/,
        );
      }),
    ),
  );

  await t.test('a wrong, expired or revoked secret proves nothing, a valid one exactly its household', async () => {
    const expired = await session(main, { seconds: -60 });
    const revoked = await session(main, { version: 7 });
    const revokedLegacy = await session(main, { version: 7, legacy: true });
    const legacy = await session(main, { legacy: true });
    const ofLocked = await session(locked);
    const oldToken = await deviceToken.createToken(main, 'abgelaufen', false, null, { scope: 'app' });
    const hardToken = await deviceToken.createToken(main, 'hart', false, null, { scope: 'app' });
    await db.run(`UPDATE api_tokens SET expires_at = now() - interval '1 minute' WHERE token = $1`, [sha(oldToken)]);
    await db.run(`UPDATE api_tokens SET hard_expires_at = now() - interval '1 minute' WHERE token = $1`, [
      sha(hardToken),
    ]);
    const deleted = await deviceToken.createToken(main, 'weg', false, null, { scope: 'app' });
    await db.run('DELETE FROM api_tokens WHERE token = $1', [sha(deleted)]);
    await as(WEB_URL, async (/** @type {import('pg').Client} */ c) => {
      const nothing = { account: /** @type {null} */ (null), sees: /** @type {unknown[]} */ ([]) };
      for (const [what, s] of Object.entries({
        wrong: 'falsch',
        empty: '',
        none: null,
        expired,
        revoked,
        revokedLegacy,
        'locked account': ofLocked,
        'expired token': oldToken,
        'hard expired token': hardToken,
        'deleted token': deleted,
        'the stored hash': sha(mainSession),
      }))
        assert.deepEqual(await prove(c, s), nothing, what);
      assert.deepEqual(await prove(c, mainSession), { account: main, sees: [main, sub] }, 'session');
      assert.deepEqual(await prove(c, token), { account: main, sees: [main, sub] }, 'token');
      assert.deepEqual(await prove(c, legacy), { account: main, sees: [main, sub] }, 'session of the old version');
    });
  });

  await t.test('a temporary table of the same name proves nothing', async () => {
    await as(WEB_URL, (/** @type {import('pg').Client} */ c) =>
      assert.rejects(c.query('CREATE TEMP TABLE account_proof (account integer)'), /permission denied/),
    );
    // The jobs role keeps TEMPORARY (catalog import): its own table is no proof either.
    await as(process.env.TEST_DATABASE_URL, (/** @type {import('pg').Client} */ c) =>
      inTx(c, async () => {
        await c.query('CREATE TEMP TABLE account_proof (account integer)');
        await c.query('INSERT INTO account_proof VALUES ($1)', [main]);
        assert.equal((await c.query('SELECT row_security_account() AS a')).rows[0].a, null);
        assert.deepEqual(await owners(c), []);
        await assert.rejects(c.query('SELECT prove_account($1)', [mainSession]), /does not belong/);
      }),
    );
  });

  await t.test('only the jobs role may name an account without its secret', async () => {
    await as(WEB_URL, async (/** @type {import('pg').Client} */ c) => {
      await assert.rejects(c.query('SELECT assert_account($1)', [main]), /permission denied for function/);
      await assert.rejects(c.query('SELECT account_proof_record($1)', [main]), /permission denied for function/);
    });
    await as(process.env.TEST_DATABASE_URL, async (/** @type {import('pg').Client} */ c) => {
      await assert.rejects(c.query('SELECT account_proof_record($1)', [main]), /permission denied for function/);
      await inTx(c, async () => {
        await c.query('SELECT assert_account($1)', [main]);
        assert.deepEqual(await owners(c), [main, sub]);
      });
    });
  });

  await t.test('a real request with session or token sees exactly its account and the household', async () => {
    /** @type {Record<string, unknown>} */
    const posed = { userId: main, username: names[0] };
    const { base } = testServer(_req, { session: posed, t });
    /** @param {{ authorization?: string }} headers */
    const numbers = async headers => {
      const r = await fetch(`${base}/api/v2/sets?accounts=all`, { headers });
      const body = await r.json();
      return [r.status, (body.sets ?? []).map((/** @type {{ set_number: unknown }} */ s) => s.set_number).sort()];
    };
    assert.deepEqual(await numbers({}), [200, [sets[main], sets[sub]]], 'session');
    for (const k of Object.keys(posed)) delete posed[k];
    assert.deepEqual(await numbers({ authorization: `Bearer ${token}` }), [200, [sets[main], sets[sub]]], 'token');
    assert.equal((await numbers({ authorization: 'Bearer falsch' }))[0], 401);
    // The frame of a request on the web role: its session proves it, a foreign id does not.
    const query = () => webAccess.all('SELECT DISTINCT user_id FROM sets WHERE user_id = ANY($1) ORDER BY 1', [ids]);
    /** @param {string} sid */
    const asRequestWith = sid => asWebRequest({ session: { userId: main }, sessionID: sid }, query);
    assert.deepEqual(
      (await asRequestWith(mainSession)).map((/** @type {{ user_id: unknown }} */ row) => row.user_id),
      [main, sub],
    );
    await assert.rejects(asRequestWith(await session(foreign)), /Nicht angemeldet/);
    const viaToken = await asWebRequest({ tokenUserId: main, headers: { authorization: `Bearer ${token}` } }, query);
    assert.deepEqual(
      viaToken.map((/** @type {{ user_id: unknown }} */ row) => row.user_id),
      [main, sub],
    );
  });

  await t.test('jobs for an account keep running, only with the jobs role', async () => {
    const { jobQueue } = S.testServices();
    const job = { type: 'voucher_balances', user_id: main };
    const seen = await jobQueue.runAsJobAccount(job, () =>
      S.testAccess().all('SELECT DISTINCT user_id FROM sets WHERE user_id = ANY($1) ORDER BY 1', [ids]),
    );
    assert.deepEqual(
      seen.map((/** @type {{ user_id: unknown }} */ row) => row.user_id),
      [main, sub],
    );
    await assert.rejects(
      jobQueue.runAsJobAccount(job, () => webAccess.all('SELECT 1 FROM sets LIMIT 1')),
      /permission denied for function assert_account/,
    );
  });

  await t.test('the start refuses a role that does not fit the process', async () => {
    const jobsAccess = S.testAccess();
    const strict = { operation: true, allowed: false };
    await checkAccountProof(webAccess, { jobs: false, ...strict });
    await checkAccountProof(jobsAccess, { jobs: true, ...strict });
    await assert.rejects(checkAccountProof(webAccess, { jobs: true, ...strict }), /jobs role/);
    await assert.rejects(checkAccountProof(jobsAccess, { jobs: false, ...strict }), /assert_account/);
    // Allowed on purpose (DB_ALLOW_WEB_ACCOUNT_ASSERT=1) or outside operation: only a warning.
    await checkAccountProof(jobsAccess, { jobs: false, operation: true, allowed: true });
    await checkAccountProof(jobsAccess, { jobs: false, operation: false, allowed: false });
  });
});
