// The interface of a database access and of the handle a transaction body gets.
import type { Pool, Client } from 'pg';
import type { Signals } from './pgNotify';
import type { DbInterface } from './types';
import type { TxHandleOf } from './transaction';
import type { TxOptions, Access } from '../src/infra/access';

/** What the body of a transaction gets: its queries and an access `db` over its
 * connection, from which the context `t` is built. */
export interface TxHandle extends TxHandleOf<Database> {}

export interface Database extends DbInterface, Access<Database> {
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
  /** With a limit for connecting and for each query where callers wait for it; without one a long migration fits. */
  ownConnection(queryTimeoutMs?: number): Promise<Client>;
  /** See withCommitCompanion (transaction.ts): applies to the transactions of this call path. */
  withCommitCompanion<T>(companion: (tx: DbInterface) => Promise<void>, work: () => T): T;
  initSchema(): Promise<boolean>;
  initSchemaOnce(): Promise<void>;
  /** Whether the connection may create schema objects: owner or superuser, not the runtime role. */
  changeMaySchema(): Promise<boolean>;
}

// SQL goes to PostgreSQL unchanged.
