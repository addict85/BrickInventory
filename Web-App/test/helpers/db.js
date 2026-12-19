'use strict';
/**
 * A test's database access (sources testData(), testAccess()). Rows stay untyped: a test reads the
 * columns its own SQL selects, and typing every query would restate the schema in each test.
 * @typedef {{
 *   all(sql: string, params?: unknown[]): Promise<any[]>,
 *   get(sql: string, params?: unknown[]): Promise<any>,
 *   run(sql: string, params?: unknown[]): Promise<{ changes: number }>,
 *   exec(sql: string): Promise<void>,
 *   transaction<T>(fn: (tx: TestTx) => Promise<T>, o?: object): Promise<T>,
 *   inTransaction(): boolean,
 *   initSchema(): Promise<boolean>,
 *   initSchemaOnce(): Promise<void>,
 *   ownConnection(): Promise<import('pg').Client>,
 *   asSuperuserConnected(): Promise<boolean>,
 *   systemFrameActs(): Promise<boolean>,
 *   notification: TestSignals,
 *   pool: TestPool,
 *   systemPool: TestPool,
 *   systemWebPool: TestPool,
 * }} TestDb
 */
/** A transaction's handle: the access, plus `db` for a nested transaction (savepoint). @typedef {TestDb & { db: TestDb }} TestTx */
/**
 * A pg pool whose query a test may wrap to count or break statements: pg's overloads cannot be
 * forwarded by a wrapper, one signature can.
 * @typedef {(text: string | import('pg').QueryConfig, ...rest: unknown[]) => Promise<import('pg').QueryResult<any>>} TestQuery
 * @typedef {Omit<import('pg').Pool, 'query' | 'connect'> & { query: TestQuery, connect(): Promise<TestClient> }} TestPool
 * @typedef {Omit<import('pg').PoolClient, 'query'> & { query: TestQuery }} TestClient
 */
/**
 * LISTEN/NOTIFY of an access (db/pgNotify.ts).
 * @typedef {{
 *   listen(channel: string, handler: (payload?: string) => void | Promise<void>): void,
 *   listensTo(channel: string): boolean,
 *   notify(channel: string, payload?: string): Promise<void>,
 *   unlisten(channel: string, handler: (payload?: string) => void | Promise<void>): void,
 *   close(): Promise<void>,
 * }} TestSignals
 */
/**
 * The test database of a test: schema, migrations on request. Without a
 * database the test is skipped — under REQUIRE_DB=1 (CI) that is
 * an error, otherwise the suite would be green there where nobody looks.
 *
 *   const db = await dataOrSkip(t, _req);
 *   if (!db) return;
 *
 * @param {import('node:test').TestContext} t
 * @param {(path: string) => any} _req  buildAndRequire() of the test file
 * @param {{ runMigrate?: boolean }} [o]
 * @returns {Promise<TestDb | null>} the access for test data (sources testData()), or null if skipped
 */
async function dataOrSkip(t, _req, { runMigrate = true } = {}) {
  const db = require('./sources').testData();
  try {
    await db.initSchema();
  } catch (e) {
    noDb(t, e);
    return null;
  }
  if (runMigrate) {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  return db;
}

/** Like dataOrSkip, but delivers the access of the code under test (helpers/sources
 * testAccess), which queries as runtime role; the same methods (all, get, run, transaction, pool).
 * @param {import('node:test').TestContext} t @param {(path: string) => any} _req
 * @param {{ runMigrate?: boolean }} [o] */
async function accessOrSkip(t, _req, o) {
  if (!(await dataOrSkip(t, _req, o))) return null;
  return require('./sources').testAccess();
}

/** For tests that check reachability themselves. @param {any} t @param {unknown} [e] */
function noDb(t, e) {
  const reason = e === undefined ? '' : `: ${e instanceof Error ? e.message : e}`;
  missingPrecondition(t, 'test DB not reachable', `the test DB is not reachable${reason}`);
}

/**
 * What cannot be checked without a database (or pg_dump, superuser …) is
 * skipped — under REQUIRE_DB=1 it is an error so that CI is not
 * green where it checked nothing.
 * @param {any} t @param {string} reason @param {string} [message]
 */
function missingPrecondition(t, reason, message = reason) {
  if (process.env.REQUIRE_DB === '1') throw new Error(`REQUIRE_DB=1, aber ${message}`);
  t.skip(reason);
}

module.exports = { dataOrSkip, accessOrSkip, noDb, missingPrecondition };
