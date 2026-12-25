/**
 * Row security follows the account the database proved itself (migration 0150). set_config('app.account')
 * changes nothing any more; whoever proves a second account inside a request (injected SQL that knows
 * another live session id) gets an error instead of data, and the ROLLBACK takes the proof back
 * (contextCheck in db/transaction.ts). Web runtime role with one connection: each request inherits
 * the previous one's connection.
 *
 * Counter-checks (measured 08.12.2026, each on its own):
 *   A  the check before COMMIT deleted in oneTimeTransaction() (db/database.ts) → red:
 *      “a second proof inside a transaction ends it as an error” (the transaction commits, the row
 *      of B stays written)
 *   B  the check deleted from the pipeline in query() → red: “a single query that proves another
 *      account …” (it returns B's rows)
 *   C  in 0280 row_security_account() without the comparison of the transaction → red: “a proof does not stick to the
 *      connection” (the next request without account sees A)
 *   D  (17.12.2026) contextCheck() with a plain SELECT instead of public.assert_context_unchanged()
 *      (migration 0167) → red: “a second proof inside a transaction …” and “a single query …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const q = require('../helpers/sources');
const _req = q.buildAndRequire();
const { accessOrSkip, missingPrecondition } = require('../helpers/db');
const { createDb, dbConfigFromEnvironment } = require(path.join(q.DIST, 'db', 'database.js'));
const { asRequest, asWebRequest } = _req('src/infra/accountContext.js');

const ids = (/** @type {{ user_id: unknown }[]} */ lines) =>
  [...new Set(lines.map(row => Number(row.user_id)))].sort((x, y) => x - y);
const FORGED = /the proven account changed within the transaction/;

test('a second account cannot be proven unnoticed within a request', { concurrency: 1 }, async t => {
  const access = await accessOrSkip(t, _req);
  if (!access) return;
  t.after(() => access.pool.end().catch(() => {}));
  if (!process.env.TEST_DB_WEB_URL || (await access.asSuperuserConnected()))
    return missingPrecondition(t, 'die App läuft als Superuser (nur npm test trennt Rollen)');
  const k = dbConfigFromEnvironment(q.currentConfig());
  const own = createDb({ ...k, connection: { connectionString: process.env.TEST_DB_OWN_URL }, system: null });
  const app = createDb({
    ...k,
    connection: { connectionString: process.env.TEST_DB_WEB_URL },
    pool: { ...k.pool, max: 1 },
    system: null,
  });
  const jobs = createDb({ ...k, pool: { ...k.pool, max: 1 }, system: null });
  t.after(async () => {
    for (const d of [app, jobs, own]) await d.pool.end().catch(() => {});
  });
  /** @param {string} name */
  const account = async name =>
    (
      await own.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
        `rg_${name}_${process.pid}`,
      ])
    ).id;
  const A = await account('a'),
    B = await account('b');
  t.after(() => own.run('DELETE FROM users WHERE id = ANY($1)', [[A, B]]).catch(() => {}));
  /** @type {Record<number, string>} */
  const sid = {};
  for (const u of [A, B]) {
    await own.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1')`, [u]);
    sid[u] = crypto.randomBytes(24).toString('hex');
    await own.run(
      `INSERT INTO user_sessions (sid, sess, expire)
       VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 hour')`,
      [sid[u], JSON.stringify({ userId: u })],
    );
  }
  /** @template T @param {number} uid @param {() => T} f */
  const as = (uid, f) => asWebRequest({ session: { userId: uid }, sessionID: sid[uid] }, f);
  /** @param {number} uid */
  const setsOf = async uid =>
    (await own.all(`SELECT set_number FROM sets WHERE user_id = $1 ORDER BY 1`, [uid])).map(
      (/** @type {{ set_number: unknown }} */ row) => row.set_number,
    );
  const proveB = `SELECT prove_account('${sid[B]}')`;

  await t.test('set_config(app.account) inside a transaction changes nothing', async () => {
    const r = await as(A, () =>
      app.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
        await tx.run(`SELECT set_config('app.account', '${B}', true)`);
        const seen = ids(await tx.all('SELECT user_id FROM sets'));
        await assert.rejects(
          tx.db.transaction(t2 => t2.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10002-1')`, [B])),
          /row-level security/,
        );
        return seen;
      }),
    );
    assert.deepEqual(r, [A]);
    assert.deepEqual(await setsOf(B), ['10001-1']);
  });

  await t.test('a second proof inside a transaction ends it as an error', async () => {
    /** @type {unknown[] | null} */
    let seen = null;
    await assert.rejects(
      as(A, () =>
        app.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
          await tx.run(proveB);
          seen = ids(await tx.all('SELECT user_id FROM sets'));
          await tx.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10002-1')`, [B]);
        }),
      ),
      FORGED,
    );
    // Row security followed the second proof inside, but nothing of it got out or stayed.
    assert.deepEqual(seen, [B], 'precondition: the query ran under the second account');
    assert.deepEqual(await setsOf(B), ['10001-1'], 'the row for B is rolled back');
    assert.deepEqual(ids(await as(A, () => app.all('SELECT user_id FROM sets'))), [A], 'the connection afterwards: A');
  });

  await t.test('a single query that proves another account gets no rows', async () => {
    await assert.rejects(
      as(A, () => app.all(`WITH w AS (${proveB}) SELECT s.user_id FROM w, LATERAL (SELECT user_id FROM sets) s`)),
      FORGED,
    );
    await assert.rejects(
      as(A, () => app.run(proveB)),
      FORGED,
    );
  });

  await t.test('a proof does not stick to the connection', async () => {
    assert.deepEqual(ids(await as(A, () => app.all('SELECT user_id FROM sets'))), [A]);
    assert.deepEqual(await app.all('SELECT user_id FROM sets'), [], 'without an account the next request sees nothing');
  });

  await t.test('switching the account through the app (asRequest) stays allowed', async () => {
    /** @param {number} uid @param {() => Promise<any[]>} f */
    const job = (uid, f) => asRequest({ apiUser: { user_id: uid } }, f);
    const r = await job(A, () =>
      jobs.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => [
        ids(await tx.all('SELECT user_id FROM sets')),
        await job(B, async () => ids(await tx.all('SELECT user_id FROM sets'))),
      ]),
    );
    assert.deepEqual(r, [[A], [B]]);
  });
});
