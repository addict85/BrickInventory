/** Access to PostgreSQL: pool, queries, transactions. Transaction state in
 * transaction.ts, retry in retry.ts, first start in schemaStart.ts. */

import { Pool, types as pgTypes, Client } from 'pg';
import type { PoolClient, PoolConfig, QueryResult } from 'pg';
import { Notification, type Signals } from './pgNotify';
import type { DbInterface } from './types';
import { errorCode, logAndContinue, reportError } from '../src/infra/error';
import { type AppConfig, databaseConnection, systemConnection, systemWebConnection } from '../src/infra/config';
import { queryWithRetry, isReading } from './retry';
import { inTransactionPath, noteQuery, rowsContext } from '../src/infra/accountContext';
import {
  runningTx,
  contextProof,
  contextCheck,
  checkProven,
  txQueries,
  commitCompanion,
  withCommitCompanion,
  innerTransaction,
  SecondConnectionInTransaction,
  newTxStatus,
  TransactionEnded,
  UnboundQuery,
  type TxHandleOf,
  type TxState,
} from './transaction';
import { initSchema, initSchemaOnce, MAY_SCHEMA_CHANGE, type FirstStart } from './schemaStart';
import { lockInventories } from './txLock';
import type { HoldingLock, TxOptions, Access } from '../src/infra/access';
import { log } from '../src/infra/log';

export { TransactionEnded, SecondConnectionInTransaction, UnboundQuery, ConcurrentSavepoint } from './transaction';
export type { FirstStart } from './schemaStart';

// All dependencies are up here: a require() in the body hides them
// and yields `any`.

/** NUMERIC as a number: we compute in ten-thousandths (src/infra/money.ts). Up to 2^53/10^4
 * Math.round(n × 10^4) hits the value exactly (NUMERIC(12,4) reaches 10^8); above that it throws instead of rounding silently. */
function numericAsNumber(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  if (Math.abs(n) >= EXACT_UNTIL) throw new RangeError(`NUMERIC ${v} is no longer exact in ten-thousandths`);
  return n;
}
const EXACT_UNTIL = Number.MAX_SAFE_INTEGER / 10_000;
pgTypes.setTypeParser(pgTypes.builtins.NUMERIC, numericAsNumber);

// A process holds at most this many connections across all its pools (runtime, system, system web), so two
// processes (web and jobs) stay at 30, far below max_connections, with room for tools and the CSV import.
const DEFAULT_POOL = 15;
/** Pool timings no installation had a reason to change, so .env no longer offers them. connectMs is what the
 * image always set (5 s): a database that does not answer sooner is down. A hanging transaction ends after
 * idleTxMs, otherwise it would hold advisory and row locks indefinitely. */
const POOL_TUNING = { min: 2, idleMs: 30_000, connectMs: 5_000, idleTxMs: 60_000, lockMs: 10_000 } as const;

/** What a connection needs; the process reads it once and passes it on. */
export interface DbConfig {
  connection: PoolConfig;
  pool: PoolConfig;
  /** The system role for the system frame; without it the frame runs over `connection`. */
  system?: PoolConfig | null;
  /** The system role for the system frame of HTTP requests (access tables only); without it `system`. */
  systemWeb?: PoolConfig | null;
  /** In tests a fallback value inside a transaction throws even outside the database (src/infra/error.ts). */
  strict?: boolean;
}

/** What the body of a transaction gets: its queries and an access `db` over its
 * connection, from which the context `t` is built. */
interface TxHandle extends TxHandleOf<Db> {}

export function dbConfigFromEnvironment(K: Readonly<AppConfig>): DbConfig {
  return {
    connection: databaseConnection(),
    system: systemConnection(),
    systemWeb: systemWebConnection(),
    strict: K.nodeEnv === 'test',
    pool: {
      max: K.pgPoolMax ?? DEFAULT_POOL,
      min: POOL_TUNING.min,
      idleTimeoutMillis: POOL_TUNING.idleMs,
      connectionTimeoutMillis: POOL_TUNING.connectMs,
      // Via the connection options instead of per request. The time zone of the
      // entry day is stored in the database (settings.syncEntryTimeZone).
      options: `-c statement_timeout=${K.pgStmtMs} -c idle_in_transaction_session_timeout=${POOL_TUNING.idleTxMs} -c lock_timeout=${POOL_TUNING.lockMs}`,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    },
  };
}

/** A row with the columns the caller reads; further ones travel along as `unknown`. */
export type Row<T extends object = object> = T & Record<string, unknown>;

// Named, so tx callbacks are type-checked.
export type { DbInterface };
export type { Hit } from './types';

// Inside an outer transaction repeatAtConflict has no effect; there its option decides.
const TX_CONFLICT = new Set(['40P01', '40001']);
const TX_RETRIES = 2;

export interface Db extends DbInterface, Access<Db> {
  readonly pool: Pool;
  /** The pool of the system role; without a role of its own the same as `pool`. */
  readonly systemPool: Pool;
  /** The pool for the system frame of HTTP requests; without a role of its own the same as `systemPool`. */
  readonly systemWebPool: Pool;
  /** Whether the system frame really reaches across accounts (BYPASSRLS, ownership, superuser, the
   *  policy `system_jobs` of the jobs system role, or the owner's `sys_*` functions of the web system role). */
  systemFrameActs(): Promise<boolean>;
  /** Whether the system frame's role lifts row security outright (BYPASSRLS, ownership or superuser). */
  systemRoleEscapes(): Promise<{ escapes: boolean; superuser: boolean }>;
  /** LISTEN/NOTIFY of this access (db/pgNotify.ts); only listens on the first listen(). Inside a
   * transaction it sends over its connection: the signal takes effect with the COMMIT. */
  readonly notification: Signals;
  transaction<T>(fn: (tx: TxHandle) => Promise<T>, o?: TxOptions): Promise<T>;
  /** Whether this access is bound to a transaction or this call path holds one open. */
  inTransaction(): boolean;
  getPoolStats(): { total: number; idle: number; waiting: number; active: number };
  databaseResponds(): Promise<boolean>;
  asSuperuserConnected(): Promise<boolean>;
  /** Whether the runtime role itself already lifts row-level security (BYPASSRLS, ownership
   *  or superuser): an installation with one role for everything would silently defeat RLS. */
  escapesRowSecurity(): Promise<boolean>;
  /** Whether the runtime role may name an account without its secret (assert_account, migration 0150). */
  mayAssertAccount(): Promise<boolean>;
  /** The tables the role of the HTTP system frame still reaches directly instead of through the owner's
   * functions: the sign-in tables of 0171, then every table with row security (0221–0225). Empty in the
   * role form of postgres/app-role.sh; also whether that role is a superuser, which no REVOKE can narrow. */
  webSignInTablesOpen(): Promise<{ tables: string[]; superuser: boolean }>;
  /** Whether set_config('app.account') still opens an account to the runtime role (before migration 0150). */
  settingOpensAccount(): Promise<boolean>;
  ownConnection(): Promise<Client>;
  /** See withCommitCompanion (transaction.ts): applies to the transactions of this call path. */
  withCommitCompanion<T>(companion: (tx: DbInterface) => Promise<void>, work: () => T): T;
  initSchema(): Promise<boolean>;
  initSchemaOnce(): Promise<void>;
  /** Whether the connection may create schema objects: owner or superuser, not the runtime role. */
  changeMaySchema(): Promise<boolean>;
}

// SQL goes to PostgreSQL unchanged.

/** Splits the process budget `total` over the runtime pool and `beside` pools of the system roles. The
 * system frames are short (sign-in tables, job bookkeeping), so each gets a fifth, at least 2; the runtime
 * role carries the requests and keeps the rest. Together they never exceed `total` (from 6 up). */
function poolShares(total: number, beside: number): { runtime: number; system: number } {
  if (!beside) return { runtime: total, system: 0 };
  const system = Math.max(2, Math.floor(total / 5));
  return { runtime: Math.max(2, total - beside * system), system };
}

const withMax = (c: PoolConfig, max: number): PoolConfig => ({ ...c, max, min: Math.min(c.min ?? 0, max) });

/** Pool of the runtime role and, if configured, of the system roles. */
function createPools(k: DbConfig): { pool: Pool; systemPool: Pool; systemWebPool: Pool } {
  const shares = poolShares(k.pool.max ?? DEFAULT_POOL, (k.system ? 1 : 0) + (k.systemWeb ? 1 : 0));
  // Pipeline: query() sends BEGIN with context, query and COMMIT at once, one round trip instead of three.
  const pool = new Pool({ ...k.connection, ...withMax(k.pool, shares.runtime), pipeline: true });
  // Without a listener, the drop of an idle connection would bring down the process.
  pool.on('error', err => {
    log.error('[db-pool] idle client error:', err.message);
  });
  const others: Pool[] = [];
  const beside = (c: PoolConfig | null | undefined, name: string, otherwise: Pool): Pool => {
    if (!c) return otherwise;
    const p = new Pool({ ...withMax(k.pool, shares.system), ...c });
    p.on('error', err => log.error(`[db-pool] idle client error (${name}):`, err.message));
    others.push(p);
    return p;
  };
  const systemPool = beside(k.system, 'System', pool);
  const systemWebPool = beside(k.systemWeb, 'System, Web', systemPool);
  if (others.length) {
    // Whoever closes the access closes pool; the system connections would otherwise keep the process alive.
    const close = pool.end.bind(pool);
    pool.end = (() => Promise.all([close(), ...others.map(p => p.end())]).then(() => undefined)) as Pool['end'];
  }
  return { pool, systemPool, systemWebPool };
}

/** What query() and oneTimeTransaction() need to know about their access. */
interface Frame {
  self: object;
  pool: Pool;
  systemPool: Pool;
  systemWebPool: Pool;
  strict: boolean;
  /** The persistent access per connection (connectionAccess). */
  perConnection: WeakMap<PoolClient, ConnectionSlot>;
}

function poolOfFrame(r: Frame): Pool {
  const { system, web } = rowsContext();
  return system ? (web ? r.systemWebPool : r.systemPool) : r.pool;
}

/** A transaction on the connection of the other role does not count; whoever switches the frame
 * in the middle of it would query over a second connection beside it (without its
 * state, possibly against its locks). That is an error: choose the frame before the transaction. */
function openTx(r: Frame): TxState | null {
  const t = runningTx();
  return t?.open && t.db === r.self ? t : null;
}
function checkFrame(r: Frame, t: TxState): void {
  if (t.pool !== poolOfFrame(r)) throw new SecondConnectionInTransaction(t.pool !== r.pool);
}
/** The unbound access never queries into an open transaction of this path. */
function watch(r: Frame): void {
  const t = openTx(r);
  if (!t) return;
  checkFrame(r, t);
  throw new UnboundQuery();
}

/** Outside a transaction: without account and system frame directly over the
 * pool, otherwise in a short one of its own so the proof applies and the
 * check before COMMIT (contextCheck) holds. The parts go out in the pipeline at once;
 * if the query fails, the COMMIT ends the aborted transaction as ROLLBACK. The
 * connection only goes back into the pool when idle, i.e. without proof. */
async function query(r: Frame, sql: string, params?: unknown[]): Promise<QueryResult> {
  watch(r);
  noteQuery();
  const proof = contextProof();
  const p = poolOfFrame(r);
  if (!proof) return p.query(sql, params);
  const client = await p.connect();
  let broken: Error | undefined;
  const teardown = (e: Error) => {
    broken = e;
  };
  client.on('error', teardown);
  const check = contextCheck(proof.account, proof.share);
  try {
    const [start, proven, result, checked, end] = await Promise.allSettled([
      client.query('BEGIN'),
      client.query(proof.sql, proof.params),
      client.query(sql, params),
      client.query(check.sql, check.params),
      client.query('COMMIT'),
    ]);
    if (client.getTransactionStatus() !== 'I') broken ??= new Error('connection not idle after COMMIT');
    for (const x of [start, proven]) if (x.status === 'rejected') throw x.reason;
    checkProven((proven as PromiseFulfilledResult<QueryResult>).value, proof);
    for (const x of [result, checked, end]) if (x.status === 'rejected') throw x.reason;
    return (result as PromiseFulfilledResult<QueryResult>).value;
  } finally {
    client.off('error', teardown);
    client.release(broken);
  }
}

async function oneTimeTransaction<T>(
  r: Frame,
  handle: (state: TxState) => TxHandle,
  fn: (tx: TxHandle) => Promise<T>,
): Promise<T> {
  const p = poolOfFrame(r);
  const client = await p.connect();
  const state = newTxStatus({ client, db: r.self, pool: p, strict: r.strict });
  let broken: Error | undefined;
  // If the connection drops in the middle of the transaction, the client reports that
  // as an 'error' event; without a listener it would end the whole process.
  const teardown = (e: Error) => {
    broken = e;
  };
  client.on('error', teardown);
  try {
    // The proof in the same round trip as BEGIN (pipeline); contextSync() follows changes afterwards.
    const proof = contextProof();
    const [begun, proven] = await Promise.allSettled([
      client.query('BEGIN'),
      proof ? client.query(proof.sql, proof.params) : null,
    ]);
    for (const x of [begun, proven]) if (x.status === 'rejected') throw x.reason;
    if (proof) {
      checkProven((proven as PromiseFulfilledResult<QueryResult>).value, proof);
      state.context = proof.key;
      state.account = proof.account;
      state.share = proof.share;
    }
    const result = await inTransactionPath(state, () => fn(handle(state)));
    await commitCompanion()?.(handle(state));
    state.open = false;
    if (!rowsContext().system) {
      const check = contextCheck(state.account, state.share);
      await client.query(check.sql, check.params);
    }
    await client.query('COMMIT');
    return result;
  } catch (e) {
    state.open = false;
    // If the ROLLBACK fails as well, the connection is broken: it must not
    // go back into the pool, and the error that caused it is reported.
    try {
      await client.query('ROLLBACK');
    } catch (rb) {
      broken = rb instanceof Error ? rb : new Error(String(rb));
    }
    throw e;
  } finally {
    client.off('error', teardown);
    client.release(broken);
  }
}

/** The locks before the body, in the same transaction. */
function lockWith<T>(body: (tx: TxHandle) => Promise<T>, lock?: readonly HoldingLock[]) {
  if (!lock?.length) return body;
  return async (tx: TxHandle) => {
    await lockInventories(tx, lock);
    return body(tx);
  };
}

async function withRetry<T>(once: () => Promise<T>, o: TxOptions): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once();
    } catch (e) {
      if (!o.repeatAtConflict || attempt >= TX_RETRIES || !TX_CONFLICT.has(errorCode(e) ?? '')) throw e;
      // Staggered, so the contenders do not meet again in lockstep.
      await new Promise(res => setTimeout(res, 25 * (attempt + 1) + Math.random() * 50));
    }
  }
}

/** The handle of a transaction or one of its savepoints (`point`): queries over
 * its connection and an access on top; a transaction inside it becomes a savepoint. */
function handle(r: Frame, access: Db, counter: { savepoints: number }, state: TxState, point: string | null): TxHandle {
  const q = txQueries(state, () => checkFrame(r, state));
  if (point === null) return { ...q, db: connectionAccess(r, access, counter, state) };
  const tdb: Db = {
    ...access,
    ...q,
    transaction: (fn, o = {}) =>
      innerTransaction(state, point, ++counter.savepoints, name =>
        lockWith(fn, o.locks)(handle(r, access, counter, state, name)),
      ),
    notification: access.notification.over(q.run),
    inTransaction: () => true,
  };
  return { ...q, db: tdb };
}

/** Per connection one persistent access for the outermost level of its transaction: the areas
 * on top of it (Area.over) are built once per connection instead of per transaction (measured a good 1 ms
 * per transaction). It queries over the transaction currently running on the connection, and only from
 * its call path; a straggler of an earlier one gets TransactionEnded. */
interface ConnectionSlot {
  state: TxState | null;
  q: DbInterface | null;
  db: Db;
}
function connectionAccess(r: Frame, access: Db, counter: { savepoints: number }, state: TxState): Db {
  const found = r.perConnection.get(state.client);
  const slot = found ?? newSpace(r, access, counter);
  if (!found) r.perConnection.set(state.client, slot);
  slot.state = state;
  slot.q = txQueries(state, () => checkFrame(r, state));
  return slot.db;
}

function newSpace(r: Frame, access: Db, counter: { savepoints: number }): ConnectionSlot {
  const active = (): { state: TxState; q: DbInterface } => {
    const { state, q } = slot;
    if (!state || !q || runningTx() !== state) throw new TransactionEnded();
    return { state, q };
  };
  const q: DbInterface = {
    all: (sql, p) => active().q.all(sql, p),
    get: (sql, p) => active().q.get(sql, p),
    run: (sql, p) => active().q.run(sql, p),
    exec: sql => active().q.exec(sql),
  };
  const slot: ConnectionSlot = {
    state: null,
    q: null,
    db: {
      ...access,
      ...q,
      transaction: (fn, o = {}) => {
        const { state } = active();
        return innerTransaction(state, null, ++counter.savepoints, name =>
          lockWith(fn, o.locks)(handle(r, access, counter, state, name)),
        );
      },
      notification: access.notification.over(q.run),
      inTransaction: () => true,
    },
  };
  return slot;
}

/** Whether the given pool's current_user already lifts row-level security on `public.sets`
 *  (superuser, BYPASSRLS or ownership) — the shared check behind systemFrameActs/escapesRowSecurity. */
async function liftsRowSecurity(pool: Pool): Promise<boolean> {
  return (
    (
      await pool.query<{ free: boolean }>(
        `SELECT r.rolsuper OR r.rolbypassrls OR pg_has_role(current_user, c.relowner, 'USAGE') AS free
           FROM pg_roles r, pg_class c WHERE r.rolname = current_user AND c.oid = 'public.sets'::regclass`,
      )
    ).rows[0]?.free === true
  );
}

/** Neither system role of web or jobs has BYPASSRLS: the jobs system role carries a named policy
 *  `system_jobs` on `public.sets` (app-role.sh), the web system role the owner's functions of 0221–0225
 *  (`sys_account_short` stands for them; a policy `system_web` from before still counts until db-grants ran). */
async function hasSystemPolicy(pool: Pool): Promise<boolean> {
  return (
    (
      await pool.query<{ yes: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_policy p, pg_roles r
                         WHERE p.polrelid = 'public.sets'::regclass AND p.polname IN ('system_web', 'system_jobs')
                           AND r.rolname = current_user AND r.oid = ANY (p.polroles))
                OR COALESCE(has_function_privilege(to_regprocedure('public.sys_account_short(integer)'), 'EXECUTE'), false)
                   AS yes`,
      )
    ).rows[0]?.yes === true
  );
}

/** In a transaction that is rolled back: what row security would make of a forged setting. */
async function settingOpensAccount(pool: Pool): Promise<boolean> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.account', '1', true)`);
    return (await c.query<{ a: number | null }>('SELECT public.row_security_account() AS a')).rows[0]?.a != null;
  } finally {
    await c.query('ROLLBACK').catch(logAndContinue('db:start-check rollback'));
    c.release();
  }
}

/** An access to the database with a pool of its own. The pool is created here, not
 * on import: whoever knows the address calls the factory. */
export function createDb(k: DbConfig, o: { firstStart?: FirstStart } = {}): Db {
  const { pool, systemPool, systemWebPool } = createPools(k);
  const r: Frame = {
    self: {},
    pool,
    systemPool,
    systemWebPool,
    strict: k.strict === true,
    perConnection: new WeakMap(),
  };
  const counter = { savepoints: 0 };

  /** All rows of a query. T is unchecked: the caller says which
   * columns its SQL returns; without that it stays `unknown`. */
  async function all<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    watch(r);
    return queryWithRetry(async () => (await query(r, sql, params)).rows, isReading(sql));
  }
  async function get<T = unknown>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await all<T>(sql, params))[0];
  }
  /** Whoever needs the new id writes RETURNING and reads with get(). */
  async function run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    watch(r);
    return queryWithRetry(async () => ({ changes: (await query(r, sql, params)).rowCount || 0 }), false);
  }
  async function transaction<T>(body: (tx: TxHandle) => Promise<T>, opt: TxOptions = {}): Promise<T> {
    watch(r);
    return withRetry(
      () => oneTimeTransaction(r, state => handle(r, access, counter, state, null), lockWith(body, opt.locks)),
      opt,
    );
  }

  /** An OWN connection that does NOT come from the pool. */
  async function ownConnection() {
    const c = new Client({ ...k.connection });
    await c.connect();
    return c;
  }
  const initBase = () => initSchema(ownConnection);

  const access: Db = {
    pool,
    systemPool,
    systemWebPool,
    systemFrameActs: async () => (await liftsRowSecurity(systemPool)) || (await hasSystemPolicy(systemPool)),
    systemRoleEscapes: async () => {
      const r = await systemPool.query<{ superuser: boolean }>(
        'SELECT rolsuper AS superuser FROM pg_roles WHERE rolname = current_user',
      );
      return { escapes: await liftsRowSecurity(systemPool), superuser: r.rows[0]?.superuser === true };
    },
    all,
    get,
    run,
    exec: async (sql: string) => {
      await query(r, sql);
    },
    transaction,
    initSchema: initBase,
    initSchemaOnce: () => initSchemaOnce(pool, initBase, o.firstStart),
    ownConnection,
    withCommitCompanion,
    notification: new Notification(k.connection, (sql, p) => run(sql, p)),
    changeMaySchema: async () => (await get<{ d: boolean }>(MAY_SCHEMA_CHANGE))?.d === true,
    inTransaction: () => openTx(r) !== null,
    getPoolStats: () => ({
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
      active: pool.totalCount - pool.idleCount,
    }),
    databaseResponds: () =>
      pool.query('SELECT 1').then(
        () => true,
        (e: unknown) => {
          reportError('health:ready', e);
          return false;
        },
      ),
    // What matters is the role of the requests, even if startup asks in the system frame.
    asSuperuserConnected: async () =>
      !!(await pool.query<{ s: boolean }>('SELECT rolsuper AS s FROM pg_roles WHERE rolname = current_user')).rows[0]
        ?.s,
    escapesRowSecurity: () => liftsRowSecurity(pool),
    mayAssertAccount: async () =>
      (
        await pool.query<{ may: boolean }>(
          `SELECT has_function_privilege('public.assert_account(integer)', 'EXECUTE') AS may`,
        )
      ).rows[0]?.may === true,
    settingOpensAccount: () => settingOpensAccount(pool),
    webSignInTablesOpen: async () => {
      const r = await systemWebPool.query<{ tables: string[]; superuser: boolean }>(
        `SELECT ARRAY(SELECT t FROM unnest(ARRAY['user_sessions', 'second_factor', 'second_factor_codes']) t
                       WHERE to_regclass('public.' || t) IS NOT NULL
                         AND has_table_privilege('public.' || t, 'SELECT, INSERT, UPDATE, DELETE'))
                || ARRAY(SELECT c.relname::text FROM pg_class c
                          WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
                            AND c.relname NOT IN ('user_sessions', 'second_factor', 'second_factor_codes')
                            AND (has_table_privilege(c.oid, 'SELECT, INSERT, UPDATE, DELETE')
                                 OR has_any_column_privilege(c.oid, 'SELECT, INSERT, UPDATE'))
                          ORDER BY 1) AS tables,
                (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser`,
      );
      return { tables: r.rows[0]?.tables ?? [], superuser: r.rows[0]?.superuser === true };
    },
  };
  return access;
}
