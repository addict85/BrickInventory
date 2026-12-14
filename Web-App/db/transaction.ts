/** The state of a transaction: row-level-security context, savepoints, stragglers
 * and frame switches. createDb() (database.ts) opens it; whoever queries in it gets
 * its handle (`tx`, `tx.db`) passed explicitly. */
import type { Pool, PoolClient, QueryResult } from 'pg';
import type { DbInterface } from './types';
import {
  companionOfPath,
  withCompanion,
  transactionOfPath,
  accountProof,
  type PathTransaction,
} from '../src/infra/accountContext';
import { DomainError } from '../src/infra/errorTexts';

/** `open` guards against stragglers after COMMIT; `db` is the access that opened it. */
export type TxState = PathTransaction & {
  client: PoolClient;
  open: boolean;
  db: object;
  pool: Pool;
  innermost: string | null;
  /** The key of the proof the transaction holds (contextProof), '' without one. */
  context: string;
  account: number | null;
  /** The share of a guest proof (prove_share); then `account` names its owner. */
  share: number | null;
};

/** The open transaction of this call path, for the guards (UnboundQuery, fallback value). */
export function runningTx(): TxState | null {
  const t = transactionOfPath();
  return t && 'client' in t ? (t as TxState) : null;
}

/** For row-level security: the database itself establishes who is asking, for this transaction
 * only (migration 0150). A request hands over its session id or token, which the database checks;
 * a job names its account, which only the jobs role may. The secret goes as a parameter, never into
 * the SQL text. The system frame is carried by the role of the connection (migration 0112). */
export interface ContextProof {
  /** Tells whether the transaction already holds this proof (contextSync). */
  key: string;
  sql: string;
  params: unknown[];
  account: number;
  share: number | null;
}

export function contextProof(): ContextProof | null {
  const p = accountProof();
  if (!p) return null;
  if ('job' in p) return { key: `job:${p.account}`, sql: ASSERT, params: [p.account], account: p.account, share: null };
  if ('share' in p)
    return { key: `share:${p.share}:${p.secret}`, sql: SHARE, params: [p.secret], account: p.account, share: p.share };
  return {
    key: `proof:${p.account}:${p.secret ?? ''}`,
    sql: PROVE,
    params: [p.secret],
    account: p.account,
    share: null,
  };
}
const PROVE = 'SELECT public.prove_account($1) AS account';
// The guest reads the masked views (migration 0157) under the same table names; local to the
// transaction, so the pooled connection goes back with its own search_path.
const SHARE =
  "SELECT public.prove_share($1) AS account, pg_catalog.set_config('search_path', 'guest_read, public', true) AS path";
const ASSERT = 'SELECT public.assert_account($1) AS account';
const CONTEXT_EMPTY = 'SELECT public.prove_account(NULL) AS account';

/** The session or token ended in the meantime (logout elsewhere, expired): the request has no
 * account any more, and the database would show it nothing. */
class AccountNotProven extends DomainError {
  constructor() {
    super('not_signed_in', 'not_signed_in');
  }
}

/** The database's answer to the proof must name the account of the frame. */
export function checkProven(r: QueryResult, proof: ContextProof): void {
  if (Number((r.rows[0] as { account?: unknown } | undefined)?.account) !== proof.account) throw new AccountNotProven();
}

/** Injected SQL that knows another live secret could prove a second account in the middle: before
 * COMMIT the proven account must still be the frame's, otherwise the transaction ends as ROLLBACK. */
export function contextCheckSql(account: number | null, share: number | null = null): string {
  if (share !== null)
    return (
      `DO $$BEGIN IF public.row_security_account() IS NOT NULL OR public.row_security_share() IS DISTINCT FROM ${Math.trunc(share)} THEN ` +
      `RAISE EXCEPTION 'the proven share changed within the transaction' USING ERRCODE = '42501'; END IF; END$$`
    );
  const expected = account === null ? 'NULL' : String(Math.trunc(account));
  return (
    `DO $$BEGIN IF public.row_security_account() IS DISTINCT FROM ${expected} THEN ` +
    `RAISE EXCEPTION 'the proven account changed within the transaction' USING ERRCODE = '42501'; END IF; END$$`
  );
}

/** If the account changes in the middle of the transaction (asRequest), the proof follows. */
async function contextSync(state: TxState): Promise<void> {
  const expected = contextProof();
  if ((expected?.key ?? '') === state.context) return;
  if (state.share !== null && expected?.share == null) await state.client.query('SET LOCAL search_path TO DEFAULT');
  if (expected) checkProven(await state.client.query(expected.sql, expected.params), expected);
  else await state.client.query(CONTEXT_EMPTY);
  state.context = expected?.key ?? '';
  state.account = expected?.account ?? null;
  state.share = expected?.share ?? null;
}

/** What the body of a transaction gets: its queries and `db`, a whole access
 * over its connection, from which the context `t` is built (src/infra/area.ts). */
export interface TxHandleOf<D> extends DbInterface {
  readonly db: D;
}

/** The queries over the transaction's connection; `check` guards the frame. */
export function txQueries(state: TxState, check: () => void): DbInterface {
  const q = async (sql: string, p?: unknown[]) => {
    openStill(state);
    check();
    await contextSync(state);
    return state.client.query(sql, p);
  };
  return {
    all: <T = unknown>(sql: string, p?: unknown[]) => q(sql, p).then(r => r.rows as T[]),
    get: <T = unknown>(sql: string, p?: unknown[]) => q(sql, p).then(r => r.rows[0] as T | undefined),
    run: (sql: string, p?: unknown[]) => q(sql, p).then(r => ({ changes: r.rowCount ?? 0 })),
    exec: (sql: string) => q(sql).then(() => undefined),
  };
}

/** Runs before the COMMIT of every outermost transaction of this call path,
 * inside it: what it writes takes effect exactly when the transaction's effect does. */
type CommitCompanion = (tx: DbInterface) => Promise<void>;
export function commitCompanion(): CommitCompanion | null {
  return (companionOfPath() as CommitCompanion | null) ?? null;
}
export function withCommitCompanion<T>(companion: CommitCompanion, work: () => T): T {
  return withCompanion(companion, work);
}

/** The connection of a finished transaction is already back in the pool: a straggler
 * (Promise.all aborts on the first error, the others keep running) would spoil
 * a stranger's transaction there. */
export class TransactionEnded extends Error {
  constructor() {
    super('query after the end of its transaction (a straggler from Promise.all?)');
  }
}
function openStill(state: TxState): void {
  if (!state.open) throw new TransactionEnded();
}

export class SecondConnectionInTransaction extends Error {
  constructor(transactionInSystemFrame: boolean) {
    super(
      transactionInSystemFrame
        ? 'query without the system frame inside a system-frame transaction: it would run on a second connection beside it.'
        : 'system frame (inSystemContext) in the middle of a transaction: the query would run on a second ' +
            'connection beside it. Enter the frame before the transaction.',
    );
  }
}

/** A query over the unbound access while a transaction is open in this call path:
 * it belongs either into the transaction (via `t`) or
 * before or after it. Silently redirecting would mean the call site does not say what applies. */
export class UnboundQuery extends Error {
  constructor() {
    super(
      'query through the unbound access (k/db) in the middle of a transaction: ask through the ' +
        'transaction’s context (t) or outside it.',
    );
  }
}

export class ConcurrentSavepoint extends Error {
  constructor(open: string) {
    super(
      `inner transaction while ${open} of the same transaction is still running (Promise.all over ` +
        'db.transaction?): savepoints of a connection are a stack, run them one after another.',
    );
  }
}

/** Inside a transaction a savepoint: if the inner part fails
 * and the caller catches that, the outer transaction stays usable. Two
 * concurrent ones would share a connection; the ROLLBACK TO of one would take
 * the other's work with it. Hence each begins in the innermost open one, and
 * which one that is is told by the handle it is called through (`rahmen`). */
export function innerTransaction<T>(
  state: TxState,
  frame: string | null,
  number: number,
  fn: (name: string) => Promise<T>,
): Promise<T> {
  if (state.innermost !== frame) return Promise.reject(new ConcurrentSavepoint(state.innermost ?? ''));
  const name = `sp_${number}`;
  state.innermost = name;
  return (async () => {
    const { client } = state;
    // ROLLBACK TO also undoes a proof from the savepoint.
    const contextBefore = state.context;
    const accountBefore = state.account;
    const shareBefore = state.share;
    try {
      openStill(state);
      await client.query(`SAVEPOINT ${name}`);
      try {
        const r = await fn(name);
        openStill(state);
        await client.query(`RELEASE SAVEPOINT ${name}`);
        return r;
      } catch (e) {
        if (!state.open) throw e;
        await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        state.context = contextBefore;
        state.account = accountBefore;
        state.share = shareBefore;
        if (e !== null && typeof e === 'object') fromSavepointCaught.add(e);
        throw e;
      }
    } finally {
      state.innermost = frame;
    }
  })();
}

/** After ROLLBACK TO SAVEPOINT the transaction is usable again: whoever catches this
 * error and delivers a replacement hides nothing. */
const fromSavepointCaught = new WeakSet<object>();

/** The state of a new transaction; it is also its guard against fallback values. */
export function newTxStatus(
  t: Omit<TxState, 'spoils' | 'open' | 'innermost' | 'context' | 'account' | 'share'>,
): TxState {
  const state: TxState = {
    ...t,
    open: true,
    innermost: null,
    context: '',
    account: null,
    share: null,
    spoils: e => state.open && !(e !== null && typeof e === 'object' && fromSavepointCaught.has(e)),
  };
  return state;
}
