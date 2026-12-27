// Connection pools of the runtime and system roles, and the start checks of what each role may see.
import { Pool } from 'pg';
import type { PoolConfig } from 'pg';
import { logAndContinue } from '../src/infra/error';
import { type AppConfig, databaseConnection, systemConnection, systemWebConnection } from '../src/infra/config';
import { log } from '../src/infra/log';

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
      // jit=off: the planner overestimates list queries with many joins, and compiling them then takes longer
      // than running them (760 of 890 ms for the unpaged manual parts).
      // Via the connection options instead of per request. The time zone of the
      // entry day is stored in the database (settings.syncEntryTimeZone).
      options: `-c jit=off -c statement_timeout=${K.pgStmtMs} -c idle_in_transaction_session_timeout=${POOL_TUNING.idleTxMs} -c lock_timeout=${POOL_TUNING.lockMs}`,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    },
  };
}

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
export function createPools(k: DbConfig): { pool: Pool; systemPool: Pool; systemWebPool: Pool } {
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

/** Whether the given pool's current_user already lifts row-level security on `public.sets`
 *  (superuser, BYPASSRLS or ownership) — the shared check behind systemFrameActs/escapesRowSecurity. */
export async function liftsRowSecurity(pool: Pool): Promise<boolean> {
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
export async function hasSystemPolicy(pool: Pool): Promise<boolean> {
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
export async function settingOpensAccount(pool: Pool): Promise<boolean> {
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
