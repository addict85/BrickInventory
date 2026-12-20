import type { DbInterface } from '../../../db/database';

/** Challenges are kept only as a hash. Before sign-in, and for another account, the owner's functions of
 * migration 0223 do the work; the signed-in account keeps its own passkeys under row security. */

/** @returns false if `atMost` challenges are already open */
export async function storeChallenge(
  db: DbInterface,
  hash: string,
  purpose: string,
  uid: number | null,
  until: Date,
  atMost: number,
): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_webauthn_challenge_put($1, $2, $3, $4, $5) AS ok', [
        hash,
        purpose,
        uid,
        until,
        atMost,
      ])
    )?.ok === true
  );
}

/** For signed challenges: only entered after a valid signature, so without an upper limit.
 * @returns false if the challenge is already consumed */
export async function markConsumed(db: DbInterface, hash: string, purpose: string, until: Date): Promise<boolean> {
  return (
    (await db.get<{ ok: boolean }>('SELECT sys_webauthn_challenge_consumed($1, $2, $3) AS ok', [hash, purpose, until]))
      ?.ok === true
  );
}

/** Delete and check in one step: a challenge is valid exactly once. */
export async function consumeChallenge(
  db: DbInterface,
  hash: string,
  purpose: string,
  uid: number | null,
): Promise<boolean> {
  return (
    (await db.get<{ ok: boolean }>('SELECT sys_webauthn_challenge_take($1, $2, $3) AS ok', [hash, purpose, uid]))
      ?.ok === true
  );
}

export function accountCredentialIds(db: DbInterface, uid: number) {
  return db.all<{ credential_id: string; transports: string | null }>(
    'SELECT credential_id, transports FROM passkeys WHERE user_id = $1',
    [uid],
  );
}

export async function createCredential(
  db: DbInterface,
  uid: number,
  credentialId: string,
  publicKey: Buffer,
  counter: number,
  transports: string | null,
  name: string,
): Promise<{ id: number; name: string } | null> {
  return (
    (await db.get<{ id: number; name: string }>(
      `INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, transports, name)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (credential_id) DO NOTHING RETURNING id, name`,
      [uid, credentialId, publicKey, counter, transports, name],
    )) ?? null
  );
}

export function byCredentialId(db: DbInterface, credentialId: string, uid: number | null) {
  // The WebAuthn counter is a uint32 in a bigint column: float8 carries it exactly as a number.
  return db.get<{ id: number; user_id: number; public_key: Buffer; sign_count: number; transports: string | null }>(
    'SELECT * FROM sys_passkey_by_credential($1, $2)',
    [credentialId, uid],
  );
}

/** Only if the counter is still the one read: two simultaneous logins do not both succeed. */
export async function advanceCounter(db: DbInterface, id: number, fresh: number, old: number): Promise<boolean> {
  return (await db.get<{ ok: boolean }>('SELECT sys_passkey_counter($1, $2, $3) AS ok', [id, fresh, old]))?.ok === true;
}

export function passkeysForAccount(db: DbInterface, uid: number) {
  return db.all<{
    id: number;
    name: string | null;
    created_at: Date;
    last_used: Date | null;
    transports: string | null;
  }>('SELECT id, name, created_at, last_used, transports FROM passkeys WHERE user_id = $1 ORDER BY created_at', [uid]);
}

export async function hasAny(db: DbInterface, uid: number): Promise<boolean> {
  return (await db.get<{ yes: boolean }>('SELECT sys_passkey_any($1) AS yes', [uid]))?.yes === true;
}

export async function deleteAllForAccount(db: DbInterface, uid: number): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_passkeys_delete_of_account($1) AS n', [uid]))?.n ?? 0;
}

export async function deletePasskeyRow(db: DbInterface, uid: number, id: number): Promise<boolean> {
  return !!(await db.run('DELETE FROM passkeys WHERE user_id = $1 AND id = $2', [uid, id])).changes;
}
