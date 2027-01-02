/** Access to PostgreSQL: pool, queries, transactions. Transaction state in
 * transaction.ts, retry in retry.ts, first start in schemaStart.ts. */

import { type Pool, types as pgTypes, Client } from 'pg';
import type { PoolClient, QueryResult } from 'pg';
import { Notification } from './pgNotify';
import type { DbInterface } from './types';
import { errorCode, reportError } from '../src/infra/error';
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
  type TxState,
} from './transaction';
import { initSchema, initSchemaOnce, MAY_SCHEMA_CHANGE, type FirstStart } from './schemaStart';
import { lockInventories } from './txLock';
import type { HoldingLock, TxOptions } from '../src/infra/access';
import { createPools, hasSystemPolicy, liftsRowSecurity, settingOpensAccount } from './pools';
import type { DbConfig } from './pools';
import type { Database, TxHandle } from './db';
export type { Database } from './db';
export { dbConfigFromEnvironment } from './pools';
export type { DbConfig } from './pools';
export type { FirstStart } from './schemaStart';

// All dependencies are up here: a require() in the body hides them
// and yields `any`.

/** NUMERIC as a number: we compute in ten-thousandths (src/contract/money.ts). Up to 2^53/10^4
 * Math.round(n × 10^4) hits the value exactly (NUMERIC(12,4) reaches 10^8); above that it throws instead of rounding silently. */
function numericAsNumber(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  if (Math.abs(n) >= EXACT_UNTIL) throw new RangeError(`NUMERIC ${v} is no longer exact in ten-thousandths`);
  return n;
}
const EXACT_UNTIL = Number.MAX_SAFE_INTEGER / 10_000;
pgTypes.setTypeParser(pgTypes.builtins.NUMERIC, numericAsNumber);

/** A row with the columns the caller reads; further ones travel along as `unknown`. */
export type Row<T extends object = object> = T & Record<string, unknown>;

// Named, so tx callbacks are type-checked.
export type { DbInterface };
export type { Hit } from './types';

// Inside an outer transaction repeatAtConflict has no effect; there its option decides.
const TX_CONFLICT = new Set(['40P01', '40001']);
const TX_RETRIES = 2;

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
function handle(
  r: Frame,
  access: Database,
  counter: { savepoints: number },
  state: TxState,
  point: string | null,
): TxHandle {
  const q = txQueries(state, () => checkFrame(r, state));
  if (point === null) return { ...q, db: connectionAccess(r, access, counter, state) };
  const tdb: Database = {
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
 * on top of it (Area.over) are built once per connection instead of per transaction, where building them
 * would cost every short transaction again. It queries over the transaction currently running on the connection, and only from
 * its call path; a straggler of an earlier one gets TransactionEnded. */
interface ConnectionSlot {
  state: TxState | null;
  q: DbInterface | null;
  db: Database;
}
function connectionAccess(r: Frame, access: Database, counter: { savepoints: number }, state: TxState): Database {
  const found = r.perConnection.get(state.client);
  const slot = found ?? newSpace(r, access, counter);
  if (!found) r.perConnection.set(state.client, slot);
  slot.state = state;
  slot.q = txQueries(state, () => checkFrame(r, state));
  return slot.db;
}

function newSpace(r: Frame, access: Database, counter: { savepoints: number }): ConnectionSlot {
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

/** An access to the database with a pool of its own. The pool is created here, not
 * on import: whoever knows the address calls the factory. */
export function createDb(k: DbConfig, o: { firstStart?: FirstStart } = {}): Database {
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
  async function ownConnection(queryTimeoutMs?: number) {
    const c = new Client({
      ...k.connection,
      ...(queryTimeoutMs && { query_timeout: queryTimeoutMs, connectionTimeoutMillis: queryTimeoutMs }),
    });
    await c.connect();
    return c;
  }
  const initBase = () => initSchema(ownConnection);

  const access: Database = {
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
