/** The call frame, the only channel via AsyncLocalStorage: who asks (row security per transaction),
 * flags for the database's guards, commit companions, request identifier (docs/architecture.md). */
import { AsyncLocalStorage } from 'node:async_hooks';

/** What reveals the account of a request: session, token or a job on behalf
 * of an account. Deliberately without Express so that counters deep down can read it. */
export interface AccountSource {
  apiUser?: { user_id?: number; is_admin?: boolean } | undefined;
  session?: { userId?: number; isAdmin?: unknown } | undefined;
  tokenUserId?: number | undefined;
  /** The plaintext session id and the bearer token of a request: the database checks them itself
   * (prove_account, migration 0150). Never logged, never in a message. */
  sessionID?: string | undefined;
  headers?: { authorization?: string | undefined } | undefined;
  /** A guest of a read-only share (src/shares): the database proves the session itself
   * (prove_share, migration 0156) and opens the owner's rows for reading only. */
  guest?: { owner: number; share: number; secret: string } | undefined;
}

/** What the guards know about the open transaction (db/transaction.ts fills it): the guard
 * against substitute values travels with it in the frame, not as process state. */
export interface PathTransaction {
  /** Does this error leave it spoiled? A savepoint that caught it does not. */
  spoils(e: unknown): boolean;
  /** In tests an error outside the database throws as well, so that the rule applies. */
  readonly strict: boolean;
}

interface Frame {
  /** Read only when asking: login sets the account later on the same object. */
  source: AccountSource | null;
  system: string | null;
  web: boolean;
  /** The open transaction of this call path: only for guards, never a way to it. */
  transaction: PathTransaction | null;
  companion: unknown;
  rid: string | null;
  /** Statements of this request, only where counting is on (QUERY_BUDGET, tests). */
  tally: { n: number } | null;
}
const EMPTY: Frame = {
  source: null,
  system: null,
  web: false,
  transaction: null,
  companion: null,
  rid: null,
  tally: null,
};
const frame = new AsyncLocalStorage<Frame>();
const now = (): Frame => frame.getStore() ?? EMPTY;
const withFrame = <T>(part: Partial<Frame>, f: () => T): T => frame.run({ ...now(), ...part }, f);

export function currentAccount(): { id: number; admin: boolean } | null {
  const q = now().source;
  if (!q) return null;
  const id = Number(q.apiUser?.user_id ?? q.session?.userId ?? q.tokenUserId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const admin = q.apiUser ? !!q.apiUser.is_admin : !!q.session?.isAdmin;
  return { id, admin };
}

/** Work across account boundaries: queries then go via the system pool (jobs service: policies `system_jobs`),
 * in an HTTP request via the web system role, which reaches accounts only through the owner's functions.
 * The reason stands at the call, findable via `inSystemContext(`. */
export function inSystemContext<T>(reason: string, f: () => T): T {
  return withFrame({ system: reason }, f);
}

/** On behalf of an account (job): without an inherited system frame and not as an HTTP request. */
export function asRequest<T>(source: AccountSource, f: () => T): T {
  return withFrame({ system: null, web: false, source }, f);
}

/** An HTTP request inherits no system frame; its own is carried by the web system role (db/database.ts). */
export function asWebRequest<T>(source: AccountSource, f: () => T): T {
  return withFrame({ system: null, web: true, source }, f);
}

export function rowsContext(): { system: boolean; web: boolean; account: number | null } {
  const r = now();
  return { system: !!r.system, web: r.web, account: currentAccount()?.id ?? null };
}

/** How the database learns the account of this frame: a request shows its secret, a job names the
 * account (only the jobs role may, migration 0150). A request without a secret for its account gets
 * `secret: null`, which proves nothing; the database layer then refuses instead of guessing. */
export type AccountProof =
  | { account: number; secret: string | null }
  | { account: number; job: true }
  | { account: number; share: number; secret: string };

export function accountProof(): AccountProof | null {
  const r = now();
  const guest = r.source?.guest;
  if (!r.system && r.web && guest) return { account: guest.owner, share: guest.share, secret: guest.secret };
  const account = currentAccount()?.id;
  if (r.system || account === undefined) return null;
  if (!r.web) return { account, job: true };
  return { account, secret: secretOf(r.source, account) };
}

/** The plaintext secret of the request's own account, also inside a system frame: the owner's functions for
 * administrators check it themselves (admin_proven, migration 0221). Null outside a request. */
export function requestSecret(): string | null {
  const r = now();
  const account = currentAccount()?.id;
  return account === undefined ? null : secretOf(r.source, account);
}

/** A guest of a share only reads: work a read would set going for the owner (price jobs, catalog
 * refreshes) waits for the owner's own visit, so a guest can neither spend his quotas nor write. */
export function guestReading(): boolean {
  const r = now();
  return !r.system && r.web && !!r.source?.guest;
}

/** The session only proves the account it belongs to; otherwise the bearer token of the request. */
function secretOf(q: AccountSource | null, account: number): string | null {
  if (q?.session?.userId === account && q.sessionID) return q.sessionID;
  const auth = q?.headers?.authorization;
  return typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : null;
}

/** A service for an account other than that of the row security would silently see less; others via asRequest.
 * @internal only tests read it */
export class ForeignAccount extends Error {
  constructor(uid: number, account: number) {
    super(`service for account ${uid} under the row security of account ${account}`);
  }
}

export function checkRequester(uid: number): void {
  if (now().system) return;
  // Without an account in the frame (startup, before login) no row security filters silently.
  const account = currentAccount()?.id;
  if (account !== undefined && account !== uid) throw new ForeignAccount(uid, account);
}

/** For the database's guards (db/transaction.ts), the idempotency's commit companion and the log. */
export function inTransactionPath<T>(transaction: PathTransaction, f: () => T): T {
  return withFrame({ transaction }, f);
}
export function transactionOfPath(): PathTransaction | null {
  return now().transaction;
}

export function withCompanion<T>(companion: unknown, f: () => T): T {
  return withFrame({ companion }, f);
}
export function companionOfPath(): unknown {
  return now().companion;
}

export const requestContext = {
  run: <T>(w: { rid: string }, f: () => T): T => withFrame({ rid: w.rid }, f),
  getStore: (): { rid: string } | undefined => {
    const rid = now().rid;
    return rid === null ? undefined : { rid };
  },
};

/** Counts the statements run below `f` into `tally`: an endpoint that grows one query per row shows. */
export function withQueryTally<T>(tally: { n: number }, f: () => T): T {
  return withFrame({ tally }, f);
}

/** Called by the database layer for every statement it sends on behalf of the caller. */
export function noteQuery(): void {
  const t = now().tally;
  if (t) t.n++;
}
