/** express-session's store over the session functions of migration 0171: the web system role has no rights
 * on user_sessions itself, so it reads one session by its hash and cannot list or dump the table. */
import session from 'express-session';
import type { Request } from 'express';
import type { Pool } from 'pg';

type Callback<T = unknown> = (err?: unknown, value?: T) => void;
type Data = session.SessionData;

const PRUNE_MS = 15 * 60 * 1000;

export class FunctionSessionStore extends session.Store {
  private pruneTimer: NodeJS.Timeout | undefined;
  /** Sessions that have a row: read from it, or written once by this request. */
  private readonly withRow = new WeakSet<object>();

  constructor(
    private readonly pool: Pool,
    /** Seconds a row lives without a cookie deadline: the idle limit. */
    private readonly ttlSec: number,
    private readonly errorLog: (err: Error) => void = () => {},
  ) {
    super();
  }

  /** The cookie's own deadline, else (null) the idle limit from the database's now: the row expires when the
   * session would. */
  private until(sess: Data | undefined): Date | null {
    const expires = sess?.cookie?.expires;
    return expires ? new Date(expires) : null;
  }

  private call<T>(sql: string, params: unknown[], cb: Callback<T> | undefined, pick: (row: unknown) => T) {
    this.schedulePrune();
    this.pool.query(sql, params).then(
      r => cb?.(null, pick(r.rows[0])),
      err => cb?.(err),
    );
  }

  override get(sid: string, cb: Callback<Data | null>): void {
    // pg parses a json column itself.
    this.call(
      'SELECT session_read($1) AS sess',
      [sid],
      cb,
      row => (row as { sess: Data | null } | undefined)?.sess ?? null,
    );
  }

  override createSession(req: Request, sess: Data) {
    const read = super.createSession(req, sess);
    this.withRow.add(read);
    return read;
  }

  /** Only a new session creates its row: a request still open across the sign-out must not bring it back. */
  override set(sid: string, sess: Data, cb?: Callback): void {
    const write = this.withRow.has(sess) ? 'session_update' : 'session_write';
    this.call(
      `SELECT ${write}($1, $2, COALESCE($3::timestamptz, now() + $4 * interval '1 second'))`,
      [sid, JSON.stringify(sess), this.until(sess), this.ttlSec],
      (err?: unknown) => {
        if (!err) this.withRow.add(sess);
        cb?.(err);
      },
      () => undefined,
    );
  }

  override touch(sid: string, sess: Data, cb?: Callback): void {
    this.call(
      `SELECT session_extend($1, COALESCE($2::timestamptz, now() + $3 * interval '1 second'))`,
      [sid, this.until(sess), this.ttlSec],
      cb,
      () => undefined,
    );
  }

  override destroy(sid: string, cb?: Callback): void {
    this.call('SELECT session_remove($1)', [sid], cb, () => undefined);
  }

  /** Expired rows go every quarter hour; unref'd, so the timer never keeps a process alive. */
  private schedulePrune(): void {
    if (this.pruneTimer) return;
    this.pruneTimer = setTimeout(() => {
      this.pool.query('SELECT session_prune()').then(
        () => {
          this.pruneTimer = undefined;
        },
        (err: Error) => {
          this.pruneTimer = undefined;
          this.errorLog(err);
        },
      );
    }, PRUNE_MS);
    this.pruneTimer.unref();
  }
}
