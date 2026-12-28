import type { DbInterface } from '../../../db/database';

/** A token family: account and created_at (to the millisecond, as it travels through JavaScript). Before
 * the token's account is proven every call goes through the owner's functions (0223), one family per call. */
export interface Family {
  uid: number;
  since: string;
}

/** The family of a token just issued, to the millisecond. */
export async function familyOfTokens(db: DbInterface, hash: string): Promise<Family | null> {
  const row = await db.get<{ uid: number; since: Date }>('SELECT * FROM sys_token_family($1)', [hash]);
  return row ? { uid: row.uid, since: new Date(row.since).toISOString() } : null;
}

/** An unconfirmed key (registered before the attestation) only applies until [unconfirmedUntil]. */
export async function familyKey(db: DbInterface, f: Family, unconfirmedUntil: Date): Promise<string | null> {
  const row = await db.get<{ k: string | null }>('SELECT sys_device_key($1, $2, $3) AS k', [
    f.uid,
    f.since,
    unconfirmedUntil,
  ]);
  return row?.k ?? null;
}

export async function familyKeyEntry(
  db: DbInterface,
  f: Family,
): Promise<{ public_key: string; attested: boolean } | null> {
  return (
    (await db.get<{ public_key: string; attested: boolean }>('SELECT * FROM sys_device_key_entry($1, $2)', [
      f.uid,
      f.since,
    ])) ?? null
  );
}

/** Only for a living, young family; an unconfirmed key may give way to an attested one.
 * @returns whether it applies now */
export async function createKey(db: DbInterface, f: Family, public_key: string, deadlineS: number): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_device_key_put($1, $2, $3, $4) AS ok', [
        f.uid,
        f.since,
        public_key,
        deadlineS,
      ])
    )?.ok === true
  );
}

/** A nonce for the attestation challenge; at most `open` per family, only for a young family. */
export async function createNonce(
  db: DbInterface,
  f: Family,
  nonce: string,
  o: { deadlineS: number; open: number; fromQr: boolean },
): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_device_nonce_put($1, $2, $3, $4, $5, $6) AS ok', [
        f.uid,
        f.since,
        nonce,
        o.deadlineS,
        o.open,
        o.fromQr,
      ])
    )?.ok === true
  );
}

/** The nonce issued at the QR pickup, as long as it is valid. */
export async function familyQrNonce(db: DbInterface, f: Family): Promise<{ nonce: string; expires_at: Date } | null> {
  return (
    (await db.get<{ nonce: string; expires_at: Date }>('SELECT * FROM sys_device_qr_nonce($1, $2)', [
      f.uid,
      f.since,
    ])) ?? null
  );
}

/** Delete and read in one step: a nonce applies exactly once and only for its family. */
export async function takeNonce(db: DbInterface, f: Family, nonce: string): Promise<boolean> {
  return (
    (await db.get<{ ok: boolean }>('SELECT sys_device_nonce_take($1, $2, $3) AS ok', [f.uid, f.since, nonce]))?.ok ===
    true
  );
}

/** At most `open` at the same time per family: picking up without redeeming does not fill the table. */
export async function createChallenge(
  db: DbInterface,
  f: Family,
  challenge: string,
  action: string,
  deadlineS: number,
  open: number,
): Promise<Date> {
  const entry = await db.get<{ expires_at: Date | null }>(
    'SELECT sys_step_up_challenge_put($1, $2, $3, $4, $5, $6) AS expires_at',
    [f.uid, f.since, challenge, action, deadlineS, open],
  );
  if (!entry?.expires_at) throw new Error('step_up_challenges: INSERT without a row');
  return entry.expires_at;
}

/** Delete and read in one step: a challenge applies exactly once, and only for its family. */
export async function takeChallenge(db: DbInterface, f: Family, challenge: string): Promise<string | null> {
  const row = await db.get<{ action: string | null }>('SELECT sys_step_up_challenge_take($1, $2, $3) AS action', [
    f.uid,
    f.since,
    challenge,
  ]);
  return row?.action ?? null;
}

export async function openApproval(
  db: DbInterface,
  f: Family,
  action: string,
  idleS: number,
  atMostS: number,
): Promise<Date> {
  const entry = await db.get<{ until_at: Date | null }>(
    'SELECT sys_step_up_approval_open($1, $2, $3, $4, $5) AS until_at',
    [f.uid, f.since, action, idleS, atMostS],
  );
  if (!entry?.until_at) throw new Error('step_up_approvals: UPSERT without a row');
  return entry.until_at;
}

/** Check and extend in one step, never beyond `max_until`. */
export async function useApproval(db: DbInterface, f: Family, action: string, idleS: number): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_step_up_approval_use($1, $2, $3, $4) AS ok', [
        f.uid,
        f.since,
        action,
        idleS,
      ])
    )?.ok === true
  );
}
