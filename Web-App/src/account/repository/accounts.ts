import type { Database, DbInterface } from '../../../db/database';
import { LOCKS } from '../../infra/lockNamespaces';
import { requestSecret } from '../../infra/accountContext';
import {
  accountAddressContext,
  accountNameContext,
  addressSearch,
  addressSearches,
  seal,
  unseal,
} from '../../infra/personalData';
import { opened } from './accountRow';
import type { Account } from './accountRow';
export { opened } from './accountRow';
export type { Account } from './accountRow';
export {
  accountByResetToken,
  accountByEmailToken,
  activeAccountByEmail,
  adoptEmailNew,
  discardEmailNew,
  discardPendingAddress,
  nameForEmailToken,
  openRegistrations,
  pendingWithoutLink,
  rememberEmailNew,
  renewEmailTokenIfAllowed,
  setPasswordByResetToken,
  setResetTokenIfAllowed,
  activateRegistration,
} from './emailTokens';

/** In the system frame every account goes through the owner's functions of migration 0221: one account,
 * name or link hash per call. The runtime role keeps its own rows under row security (changeNames,
 * accessesOfAccount, deleteAccess, deleteOtherAccesses, mustChangePassword). */

export type AccountShort = { id: number; username: string; is_admin: boolean; must_change_password: boolean };

export type Profile = Pick<Account, 'id' | 'username' | 'email' | 'first_name' | 'last_name' | 'email_verified'> & {
  new_email: string | null;
};
export type AccountInList = Pick<Account, 'id' | 'username' | 'is_admin' | 'is_active' | 'created_at'> & {
  awaiting_confirmation: boolean;
};

export function accountShort(db: DbInterface, id: number): Promise<AccountShort | undefined> {
  return db.get<AccountShort>('SELECT * FROM sys_account_short($1)', [id]);
}

export async function accountFull(db: DbInterface, id: number): Promise<Account | undefined> {
  return opened(await db.get<Account>('SELECT * FROM sys_account_full($1)', [id]));
}

export async function profileRow(db: DbInterface, id: number): Promise<Profile | undefined> {
  return opened(await db.get<Profile>('SELECT * FROM sys_account_profile($1)', [id]));
}

/** Login looks up name OR email case-insensitively — so both must be unique across both columns. */
export async function nameTaken(db: DbInterface, name: string, except: number): Promise<boolean> {
  return (
    (
      await db.get<{ taken: boolean }>('SELECT sys_account_name_taken($1, $2, $3) AS taken', [
        name,
        except,
        addressSearches(name),
      ])
    )?.taken === true
  );
}

/** The names go into the statement, not as parameters — hence a fixed list. Only
 * these columns may be written by the runtime role (migration 0117). */
const NAME_COLUMNS = new Set(['first_name', 'last_name']);

export async function changeNames(db: DbInterface, id: number, fields: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(fields);
  if (!columns.length) return;
  for (const s of columns) if (!NAME_COLUMNS.has(s)) throw new Error(`name column not allowed: ${s}`);
  const sealed = (s: string) =>
    seal(fields[s] as string | null | undefined, accountNameContext(id, s as 'first_name' | 'last_name'));
  await db.run(
    `UPDATE users SET ${columns.map((s, i) => `${s}=$${i + 1}`).join(',')} WHERE id=$${columns.length + 1}`,
    [...columns.map(sealed), id],
  );
}

/** The name is what you log in with: only the system role writes it. */
export async function changeUsernames(db: DbInterface, id: number, name: string): Promise<void> {
  await db.get('SELECT sys_account_rename($1, $2)', [id, name]);
}

/** Administrators only: the function checks the request's secret itself. */
export function allAccounts(db: DbInterface): Promise<AccountInList[]> {
  return db.all<AccountInList>('SELECT * FROM sys_account_list($1)', [requestSecret()]);
}

/** Only the accounts whose address the database already finds suspicious; the caller applies its own rule. */
export async function invalidAddresses(db: DbInterface): Promise<{ id: number; email: string }[]> {
  const rows = await db.all<{ id: number; email: string }>('SELECT id, email FROM sys_account_invalid_addresses()');
  return rows.map(row => ({ id: row.id, email: unseal(row.email, accountAddressContext(row.id)) ?? '' }));
}

export async function activeAdmin(db: DbInterface): Promise<number[]> {
  return (await db.all<{ id: number }>('SELECT id FROM sys_account_active_admins() AS id')).map(row => row.id);
}

/** An assigned password is known to the admin and whoever passed it on: only until the first change. */
export async function insertAccount(
  db: DbInterface,
  username: string,
  hash: string,
  admin: boolean,
): Promise<number | null> {
  const fresh = await db.get<{ id: number | null }>('SELECT sys_account_add($1, $2, $3, $4) AS id', [
    requestSecret(),
    username,
    hash,
    admin,
  ]);
  return fresh?.id ?? null;
}

export const LAST_ADMIN = 'last_admin' as const;

type FlagOutcome = 'true' | 'false' | 'last_admin' | 'missing';
const flagResult = (r: FlagOutcome | undefined): { before: boolean } | typeof LAST_ADMIN | undefined =>
  r === 'last_admin' ? LAST_ADMIN : r === 'true' || r === 'false' ? { before: r === 'true' } : undefined;

/** Without the lock, two concurrent revocations would each still see the other as admin
 * (READ COMMITTED), and none would remain. It holds until the end of the caller's
 * transaction; without one it would end with the query and protect nothing. */
async function underAdminLock<T>(tx: Database, fn: (tx: DbInterface) => Promise<T>): Promise<T> {
  if (!tx.inTransaction()) throw new Error('the admin lock only holds inside a transaction (k.transact)');
  await tx.get<unknown>('SELECT pg_advisory_xact_lock($1, 0)', [LOCKS.ADMIN_INVENTORY]);
  return fn(tx);
}

/** @returns the state before the change, undefined without an account, or LAST_ADMIN */
export async function setAdmin(
  db: Database,
  id: number,
  yes: boolean,
): Promise<{ before: boolean } | typeof LAST_ADMIN | undefined> {
  return underAdminLock(db, async tx =>
    flagResult(
      (await tx.get<{ r: FlagOutcome }>('SELECT sys_account_set_admin($1, $2, $3) AS r', [requestSecret(), id, yes]))
        ?.r,
    ),
  );
}

/** @returns the state before the change, undefined without an account, or LAST_ADMIN */
export async function writeActive(
  db: Database,
  id: number,
  yes: boolean,
): Promise<{ before: boolean } | typeof LAST_ADMIN | undefined> {
  return underAdminLock(db, async tx =>
    flagResult(
      (await tx.get<{ r: FlagOutcome }>('SELECT sys_account_set_active($1, $2, $3) AS r', [requestSecret(), id, yes]))
        ?.r,
    ),
  );
}

/** A password set by someone else is also known to the admin: the owner replaces it. */
export async function setPasswordHash(db: DbInterface, id: number, hash: string): Promise<boolean> {
  return (await db.get<{ ok: boolean }>('SELECT sys_account_password_set($1, $2) AS ok', [id, hash]))?.ok === true;
}

/** Own password changed: the request to do so is settled as well. */
export async function setOwnPassword(db: DbInterface, id: number, hash: string): Promise<void> {
  await db.get('SELECT sys_account_password_own($1, $2)', [id, hash]);
}

export async function accountExists(db: DbInterface, id: number): Promise<boolean> {
  return (await db.get<{ yes: boolean }>('SELECT sys_account_exists($1) AS yes', [id]))?.yes === true;
}

/** Never the own account and never the last active admin; the copies before migrations lose it too.
 * @returns false without an account or for the own one */
export async function deleteAccount(
  db: Database,
  id: number,
  own: number | null,
): Promise<boolean | typeof LAST_ADMIN> {
  return underAdminLock(db, async tx => {
    const r = await tx.get<{ r: 'deleted' | 'last_admin' | 'missing' }>('SELECT sys_account_delete($1, $2, $3) AS r', [
      requestSecret(),
      id,
      own,
    ]);
    return r?.r === 'deleted' ? true : r?.r === 'last_admin' ? LAST_ADMIN : false;
  });
}

/** The own account; the last active admin stays. */
export async function deleteOwnAccount(db: Database, id: number): Promise<boolean> {
  return underAdminLock(
    db,
    async tx => (await tx.get<{ ok: boolean }>('SELECT sys_account_delete_own($1) AS ok', [id]))?.ok === true,
  );
}

/** Registrations whose address is not confirmed after `days` days, with their copies before migrations. */
export async function deleteOpenRegistrations(tx: DbInterface, days: number): Promise<number> {
  return (await tx.get<{ n: number }>('SELECT sys_account_delete_open_registrations($1) AS n', [days]))?.n ?? 0;
}

export async function accountWithEmail(
  db: DbInterface,
  email: string,
): Promise<(Omit<AccountShort, 'must_change_password'> & { email: string }) | undefined> {
  const row = await db.get<Omit<AccountShort, 'must_change_password'> & { email: string }>(
    'SELECT * FROM sys_account_by_address($1, $2)',
    [email, addressSearches(email)],
  );
  return row && { ...row, email: unseal(row.email, accountAddressContext(row.id)) ?? '' };
}

/** A taken name or address fails with 23505. */
export async function registerAccount(
  db: DbInterface,
  k: {
    username: string;
    email: string;
    first_name?: string | null | undefined;
    last_name?: string | null | undefined;
    hash: string;
    tokenHash: string;
    until: Date;
  },
): Promise<number | null> {
  const id = (await db.get<{ id: number }>('SELECT sys_account_reserve_id() AS id'))!.id;
  const fresh = await db.get<{ id: number | null }>(
    'SELECT sys_account_register($1, $2, $3, $4, $5, $6, $7, $8, $9) AS id',
    [
      id,
      k.username,
      seal(k.email, accountAddressContext(id)),
      addressSearch(k.email),
      k.tokenHash,
      k.until,
      seal(k.first_name, accountNameContext(id, 'first_name')),
      seal(k.last_name, accountNameContext(id, 'last_name')),
      k.hash,
    ],
  );
  return fresh?.id ?? null;
}

export interface Access {
  token: string;
  label: string | null;
  created_at: Date;
  last_used: Date | null;
  hard_expires_at: Date | null;
  expires_at: Date | null;
  scope: 'app' | 'voll';
  ip_range: string | null;
  never_expires: boolean;
  rotated_at: Date;
}

/** A swapped token within its overlap no longer counts as a device of its own. */
export function accessesOfAccount(db: DbInterface, uid: number): Promise<Access[]> {
  return db.all<Access>(
    `SELECT token, label, created_at, last_used, hard_expires_at, LEAST(expires_at, hard_expires_at) AS expires_at,
            scope, ip_range, never_expires, rotated_at
       FROM api_tokens
      WHERE user_id = $1 AND replaced_by IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
        AND (hard_expires_at IS NULL OR hard_expires_at > NOW())
      ORDER BY created_at DESC`,
    [uid],
  );
}

export function tokenState(
  db: DbInterface,
  hash: string,
): Promise<
  | {
      scope: 'app' | 'voll';
      expires_at: Date | null;
      hard_expires_at: Date | null;
      never_expires: boolean;
      rotated_at: Date;
    }
  | undefined
> {
  return db.get('SELECT * FROM sys_token_state($1)', [hash]);
}

/** Equality on the whole identifier, no prefix. A predecessor within its
 * overlap goes too, but does not count as a device of its own. */
export async function deleteAccess(
  db: DbInterface,
  uid: number,
  key: string,
): Promise<{ count: number; label: string | null }> {
  const r = await db.get<{ n: number; label: string | null }>(
    `WITH weg AS (DELETE FROM api_tokens WHERE user_id = $1 AND (left(token, 16) = $2 OR left(replaced_by, 16) = $2)
                  RETURNING replaced_by, label)
     SELECT count(*) FILTER (WHERE replaced_by IS NULL)::int AS n, max(label) AS label FROM weg`,
    [uid, key],
  );
  return { count: r?.n ?? 0, label: r?.label ?? null };
}

/** All app accesses except `own`, including its predecessor and successor within the overlap. Runs in the
 * system frame of withAccessEnd, so through the owner's function. */
export async function deleteOtherAccesses(db: DbInterface, uid: number, own: string | null): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_tokens_delete_other($1, $2) AS n', [uid, own]))?.n ?? 0;
}

/** The session that stays carries the new version at once: the database proves the rest of this
 * request from the stored row (migration 0150), not from the copy the request writes back at its end. */
export async function deleteOtherSessions(
  db: DbInterface,
  uid: number,
  ownSidHash: string,
  version: number,
): Promise<number> {
  const r = await db.get<{ n: number }>('SELECT account_sessions_end_versioned($1, NULL, $2, $3) AS n', [
    uid,
    ownSidHash,
    version,
  ]);
  return r?.n ?? 0;
}

export async function mustChangePassword(db: DbInterface, uid: number): Promise<boolean> {
  const r = await db.get<{ must_change_password: boolean }>('SELECT must_change_password FROM users WHERE id = $1', [
    uid,
  ]);
  return r?.must_change_password === true;
}

export function accountByLoginName(db: DbInterface, name: string) {
  return db.get<{ identifier: string; id: number | null }>('SELECT * FROM sys_account_login_lookup($1, $2)', [
    name,
    addressSearches(name),
  ]);
}

/** „Das war ich nicht“: discards the pending address, or puts the old one back if the new one
 * was confirmed meanwhile and no other account took the old one. Consumes the link.
 * @returns the account, or null if the link is unknown or expired */
export async function takeBackEmailRow(tx: DbInterface, hash: string): Promise<number | null> {
  return (await tx.get<{ id: number | null }>('SELECT sys_account_address_take_back($1) AS id', [hash]))?.id ?? null;
}
