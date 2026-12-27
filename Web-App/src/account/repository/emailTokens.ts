// Address change, registration and password reset: the tokens an account receives by email.
import { opened, type Account } from './accountRow';
import type { DbInterface } from '../../../db/database';
import { accountAddressContext, addressSearch, addressSearches, seal, unseal } from '../../infra/personalData';

/** An intruder may have triggered it. @returns the discarded address or null */
export async function discardPendingAddress(db: DbInterface, id: number): Promise<string | null> {
  const r = await db.get<{ address: string | null }>('SELECT sys_account_address_discard($1) AS address', [id]);
  return unseal(r?.address, accountAddressContext(id));
}

export async function rememberEmailNew(
  db: DbInterface,
  id: number,
  email: string,
  tokenHash: string,
  until: Date,
  revert: { hash: string; until: Date } | null = null,
): Promise<void> {
  // The address to go back to is the one the change mail goes to: the current one.
  await db.get('SELECT sys_account_address_remember($1, $2, $3, $4, $5, $6, $7)', [
    id,
    seal(email, accountAddressContext(id)),
    addressSearch(email),
    tokenHash,
    until,
    revert?.hash ?? null,
    revert?.until ?? null,
  ]);
}

export async function accountByEmailToken(db: DbInterface, hash: string): Promise<number | undefined> {
  return (
    (await db.get<{ id: number | null }>('SELECT sys_account_by_address_token($1) AS id', [hash]))?.id ?? undefined
  );
}

/** Only here is the address assigned: what was free at request time may be taken by now.
 * Under the row lock, in the caller's transaction. @returns false if the address is taken */
export async function adoptEmailNew(tx: DbInterface, id: number, hash: string): Promise<boolean> {
  return (await tx.get<{ ok: boolean }>('SELECT sys_account_address_adopt($1, $2) AS ok', [id, hash]))?.ok === true;
}

/** A failure consumes the link as well. */
export async function discardEmailNew(db: DbInterface, id: number, hash: string): Promise<void> {
  await db.get('SELECT sys_account_address_token_discard($1, $2)', [id, hash]);
}

/** Only the name: whoever has the link sees before redeeming which account it belongs to. */
export async function nameForEmailToken(db: DbInterface, hash: string): Promise<string | null> {
  return (
    (await db.get<{ name: string | null }>('SELECT sys_account_name_for_address_token($1) AS name', [hash]))?.name ??
    null
  );
}

export async function openRegistrations(db: DbInterface, email: string): Promise<number> {
  return (
    (await db.get<{ n: number }>('SELECT sys_account_open_registrations($1, $2) AS n', [email, addressSearches(email)]))
      ?.n ?? 0
  );
}

/** Like adoptEmailNew, but without a link: the address may belong to another account by now.
 * In the caller's transaction; a concurrent winner shows up there as 23505. */
export async function activateRegistration(tx: DbInterface, id: number): Promise<'ok' | 'not_pending' | 'taken'> {
  const r = await tx.get<{ r: 'ok' | 'not_pending' | 'taken' }>('SELECT sys_account_registration_release($1) AS r', [
    id,
  ]);
  return r?.r ?? 'not_pending';
}

/** Legacy data from migration 0096: pending without a valid link. */
export async function pendingWithoutLink(db: DbInterface): Promise<number[]> {
  return (await db.all<{ id: number }>('SELECT id FROM sys_account_pending_without_link() AS id')).map(row => row.id);
}

export async function activeAccountByEmail(db: DbInterface, email: string): Promise<Account | undefined> {
  return opened(
    await db.get<Account>('SELECT * FROM sys_account_active_by_address($1, $2)', [email, addressSearches(email)]),
  );
}

/** The time of the last link follows from its expiry; the condition
 * in the UPDATE lets only one through even with concurrent requests.
 * @returns false if the last link is younger than `pauseMin` */
export async function setResetTokenIfAllowed(
  db: DbInterface,
  id: number,
  hash: string,
  validMin: number,
  pauseMin: number,
): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_account_reset_token_put($1, $2, $3, $4) AS ok', [
        id,
        hash,
        validMin,
        pauseMin,
      ])
    )?.ok === true
  );
}

/** Like setResetTokenIfAllowed. Only if exactly one open registration names the address:
 * with several, a link to an account created by someone else would go to its owner. */
export async function renewEmailTokenIfAllowed(
  db: DbInterface,
  email: string,
  hash: string,
  validStd: number,
  pauseMin: number,
): Promise<{ id: number; email: string } | undefined> {
  const row = await db.get<{ id: number; email: string }>(
    'SELECT * FROM sys_account_address_token_renew($1, $2, $3, $4, $5)',
    [email, addressSearches(email), hash, validStd, pauseMin],
  );
  return row && { id: row.id, email: unseal(row.email, accountAddressContext(row.id)) ?? '' };
}

export function accountByResetToken(
  db: DbInterface,
  hash: string,
): Promise<{ id: number; username: string } | undefined> {
  return db.get<{ id: number; username: string }>('SELECT * FROM sys_account_by_reset_token($1)', [hash]);
}

/** Check and consume in one statement: otherwise two concurrent requests with
 * the same link would both set a password. */
export function setPasswordByResetToken(
  db: DbInterface,
  tokenHash: string,
  hash: string,
): Promise<{ id: number } | undefined> {
  return db
    .get<{ id: number | null }>('SELECT sys_account_reset_password($1, $2) AS id', [tokenHash, hash])
    .then(r => (r?.id ? { id: r.id } : undefined));
}
