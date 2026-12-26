import { log } from '../../infra/log';
import type { Row, DbInterface } from '../../../db/database';
import { addressSearches } from '../../infra/personalData';
import { opened } from './accounts';
/** Tokens are only stored as SHA-256 in the table; every function takes the hash, never the plaintext. */

export type TokenScope = 'app' | 'voll';

export type TokenRow = {
  user_id: number;
  expires_at: string | Date | null;
  hard_expires_at: string | Date | null;
  last_used: string | Date | null;
  sliding: boolean;
  never_expires: boolean;
  scope: TokenScope;
  rotated_at: string | Date | null;
  previous_token: string | null;
  label: string | null;
  ip_range: string | null;
  created_at: string | Date;
  username: string;
  account_is_admin: boolean;
  is_admin?: boolean;
  must_change_password: boolean;
};

/** Deadlines and account state in the query: an expired token or one of a deactivated account is never returned. */
export function validToken(db: DbInterface, hash: string) {
  return db.get<TokenRow>('SELECT * FROM sys_token_valid($1)', [hash]);
}

/** The HMAC of a server proof under the token hash `id` stands for, or under `decoy` when there is none: the
 * database computes it (0282), so the hash itself never reaches the web process. */
export async function serverProof(
  db: DbInterface,
  o: { id: string; decoy: string; nonce: string; host: string; port: number; spki: string },
): Promise<string> {
  const r = await db.get<{ proof: string }>('SELECT sys_token_server_proof($1, $2, $3, $4, $5, $6) AS proof', [
    o.id,
    o.decoy,
    o.nonce,
    o.host,
    o.port,
    o.spki,
  ]);
  if (!r) throw new Error('sys_token_server_proof returned no row');
  return r.proof;
}

/** The first use of the successor: the predecessor counts as consumed. */
export async function endOverlap(db: DbInterface, previous_token: string, hash: string): Promise<void> {
  await db.get('SELECT sys_token_end_overlap($1, $2)', [previous_token, hash]);
}

/** At most one write per day, even across several processes. */
export async function touchToken(db: DbInterface, hash: string, idleDays: number, area: string | null): Promise<void> {
  await db.get('SELECT sys_token_touch($1, $2, $3)', [hash, idleDays, area]);
}

export type NewToken = {
  hash: string;
  userId: number;
  label: string;
  scope: TokenScope;
  area: string | null;
  /** 'kurz' = seven fixed days (or fewer, if fixedDays is smaller) */
  kind: 'gleitend' | 'kurz';
  idleDays: number;
  /** The fixed end (hard_expires_at) in days; every token has one. */
  fixedDays: number;
};

export async function insertToken(db: DbInterface, t: NewToken): Promise<void> {
  await db.get('SELECT sys_token_create($1, $2, $3, $4, $5, $6, $7, $8)', [
    t.hash,
    t.userId,
    t.label,
    t.scope,
    t.area,
    t.kind === 'gleitend',
    t.idleDays,
    t.fixedDays,
  ]);
}

/** Token families are matched to the millisecond, as created_at travels through JavaScript. */
const family = (column: string) => `date_trunc('milliseconds', ${column})`;

/** Rows from before migration 0126 or from an older process: a fixed end from now on. */
export async function boundUnlimited(db: DbInterface, maxDays: number): Promise<number> {
  return (
    (
      await db.run(
        `UPDATE api_tokens SET hard_expires_at = NOW() + make_interval(days => $1), never_expires = FALSE
          WHERE hard_expires_at IS NULL`,
        [maxDays],
      )
    ).changes || 0
  );
}

export type SwapOutcome = {
  outcome: 'none' | 'copy' | 'running' | 'swapped';
  user_id: number | null;
  label: string | null;
  scope: TokenScope | null;
  expires_at: Date | null;
  hard_expires_at: Date | null;
  never_expires: boolean | null;
  rotated_at: Date | null;
  old_valid_until: Date | null;
};

/** The whole swap under the row lock of the old token, which is its only credential (sys_token_swap, 0222). */
export async function swapToken(
  db: DbInterface,
  o: { previous: string; fresh: string; idleDays: number; area: string | null; overlapS: number; lockS: number },
): Promise<SwapOutcome> {
  const r = await db.get<SwapOutcome>('SELECT * FROM sys_token_swap($1, $2, $3, $4, $5, $6)', [
    o.previous,
    o.fresh,
    o.idleDays,
    o.area,
    o.overlapS,
    o.lockS,
  ]);
  if (!r) throw new Error('sys_token_swap returned no row');
  return r;
}

/** A consumed token came back: its family ends including successors. Only after
 * the grace period, otherwise it would hit requests still in flight with the old one. */
export function lockFamily(db: DbInterface, hash: string, gracePeriodSec: number) {
  return db.get<{ user_id: number; label: string | null }>('SELECT * FROM sys_token_family_lock($1, $2)', [
    hash,
    gracePeriodSec,
  ]);
}

export async function deleteOrphanedConsumed(db: DbInterface): Promise<number> {
  return (
    (
      await db.run(`DELETE FROM api_tokens_consumed v WHERE NOT EXISTS
    (SELECT 1 FROM api_tokens t WHERE t.user_id = v.user_id AND ${family('t.created_at')} = v.token_family)`)
    ).changes || 0
  );
}

export async function deleteTokenRow(db: DbInterface, hash: string): Promise<void> {
  await db.get('SELECT sys_token_delete($1)', [hash]);
}

export async function deleteTokensOfAccount(
  db: DbInterface,
  userId: number,
  except: string | null = null,
): Promise<void> {
  await db.get('SELECT sys_tokens_delete_of_account($1, $2)', [userId, except]);
}

/** Keeps the `keep` most recently used besides `own` (the hash of the id); the others fall. */
export async function capSessions(db: DbInterface, userId: number, own: string, keep: number): Promise<number> {
  const r = await db.get<{ n: number }>('SELECT account_sessions_cap($1, $2, $3) AS n', [userId, own, keep]);
  return r?.n ?? 0;
}

/** Counts only tokens without a successor: a swapped one in its overlap is the same device. */
export async function capTokens(db: DbInterface, userId: number, own: string, keep: number): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_tokens_cap($1, $2, $3) AS n', [userId, own, keep]))?.n ?? 0;
}

export async function deleteSessionsOfAccount(
  db: DbInterface,
  userId: number,
  except: string | null = null,
): Promise<void> {
  await db.get('SELECT account_sessions_end($1, $2)', [userId, except]);
}

export interface SessionRow {
  sid: string;
  device: string | null;
  signed_in_ms: string | null;
  is_admin: boolean;
  expire: Date;
}

/** The account's browser sessions; `sid` is the stored hash, never the cookie value. */
export function sessionsOfAccount(db: DbInterface, userId: number): Promise<SessionRow[]> {
  return db.all<SessionRow>('SELECT sid, device, signed_in_ms, is_admin, expire FROM account_sessions($1)', [userId]);
}

/** Deletes one session and moves the account's others to the new version, so that only the ended one
 * fails the version check if a running request writes it back. */
export async function endSessionRow(db: DbInterface, userId: number, sid: string, version: number): Promise<number> {
  const r = await db.get<{ n: number }>('SELECT account_sessions_end_versioned($1, $2, NULL, $3) AS n', [
    userId,
    sid,
    version,
  ]);
  return r?.n ?? 0;
}

/** null: account missing or locked. */
export async function sessionVersion(db: DbInterface, uid: number): Promise<number | null> {
  return (await db.get<{ v: number | null }>('SELECT sys_account_session_version($1) AS v', [uid]))?.v ?? null;
}

export async function countSessionVersionHigh(db: DbInterface, uid: number): Promise<number> {
  return (await db.get<{ v: number | null }>('SELECT sys_account_session_version_raise($1) AS v', [uid]))?.v ?? 0;
}

export async function pullOldRowsAfter(db: DbInterface, idleDays: number): Promise<number> {
  return (
    (
      await db.run(
        `UPDATE api_tokens
        SET sliding = TRUE,
            expires_at = COALESCE(last_used, created_at) + make_interval(days => $1)
      WHERE expires_at IS NULL AND NOT never_expires`,
        [idleDays],
      )
    ).changes || 0
  );
}

/** Both deadlines in one statement — a second one would be the place where a rule is missing. */
export async function deleteExpiredAccesses(db: DbInterface): Promise<number> {
  return (
    (
      await db.run(
        `DELETE FROM api_tokens
      WHERE (expires_at      IS NOT NULL AND expires_at      < NOW())
         OR (hard_expires_at IS NOT NULL AND hard_expires_at < NOW())`,
      )
    ).changes || 0
  );
}

/** NOT never_expires: a row without a date is legacy data or the explicit choice "unlimited". */
export async function deleteUnused(db: DbInterface, idleDays: number): Promise<number> {
  return (
    (
      await db.run(
        `DELETE FROM api_tokens
      WHERE expires_at IS NULL AND NOT never_expires
        AND COALESCE(last_used, created_at) < NOW() - make_interval(days => $1)`,
        [idleDays],
      )
    ).changes || 0
  );
}

/** Two hits (a name equal to another account's address, only possible in
 * legacy data) mean "no account": which one was meant cannot be decided. */
export async function accountToLogin(db: DbInterface, name: string) {
  const hits = await db.all<
    Row<{
      id: number;
      password_hash: string;
      is_active: boolean;
      email_verified: boolean;
      is_admin: boolean;
      email: string | null;
      registration_pending: boolean;
    }>
  >('SELECT * FROM sys_account_for_login($1, $2)', [name, addressSearches(name)]);
  if (hits.length > 1) log.warn('[login] name matches two accounts (username and address) — login refused');
  return hits.length === 1 ? opened(hits[0]) : undefined;
}

/** Only if the old hash still applies: a password changed concurrently stays. */
export async function replacePasswordHash(db: DbInterface, id: number, previous: string, fresh: string): Promise<void> {
  await db.get('SELECT sys_account_password_rehash($1, $2, $3)', [id, previous, fresh]);
}

/** The highest bcrypt cost among hashes that are not argon2 yet, null when there are none.
 * A non-argon2 hash of another form counts as the old default cost 12. */
export async function legacyHashCost(db: DbInterface): Promise<number | null> {
  return (await db.get<{ cost: number | null }>('SELECT sys_legacy_hash_cost() AS cost'))?.cost ?? null;
}

export async function setPasskeyOnly(db: DbInterface, id: number, on: boolean): Promise<void> {
  await db.get('SELECT sys_account_passkey_only_put($1, $2)', [id, on]);
}

/** The stored choice; it applies only together with a passkey (passkeyOnly.ts). */
export async function passkeyOnlyChoice(db: DbInterface, id: number): Promise<boolean> {
  return (await db.get<{ yes: boolean }>('SELECT sys_account_passkey_only($1) AS yes', [id]))?.yes === true;
}

export async function passwordHash(db: DbInterface, id: number) {
  const r = await db.get<{ password_hash: string | null }>('SELECT sys_account_password_hash($1) AS password_hash', [
    id,
  ]);
  return r?.password_hash ? { password_hash: r.password_hash } : undefined;
}
