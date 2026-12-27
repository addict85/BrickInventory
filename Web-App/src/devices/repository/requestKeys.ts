import type { DbInterface } from '../../../db/database';
import type { Family } from './deviceKeys';

export async function familyRequestKey(db: DbInterface, f: Family): Promise<string | null> {
  return (await db.get<{ k: string | null }>('SELECT sys_request_key($1, $2) AS k', [f.uid, f.since]))?.k ?? null;
}

/** The `since` of every family of the account with a request key, to the millisecond as Family carries it, and
 * whether the key was attested. */
export async function boundFamilies(db: DbInterface, uid: number): Promise<[since: string, attested: boolean][]> {
  const rows = await db.all<{ since: Date; attested: boolean }>(
    'SELECT token_family AS since, attested FROM request_keys WHERE user_id = $1',
    [uid],
  );
  return rows.map(r => [new Date(r.since).toISOString(), r.attested]);
}

/** Living token families of every account bound to a key without attestation. */
export async function unattestedFamilies(db: DbInterface): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_request_keys_unattested() AS n'))?.n ?? 0;
}

/** Living token families of every account without a request key: what REQUEST_PROOF_REQUIRED_FROM would end. */
export async function unboundFamilies(db: DbInterface): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_request_keys_unbound() AS n'))?.n ?? 0;
}

/** Only for a living, young family and never over an existing key: a family stays bound to its first key.
 * @returns whether the row was written */
export async function createRequestKey(
  db: DbInterface,
  f: Family,
  public_key: string,
  attested: boolean,
  deadlineS: number,
): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_request_key_put($1, $2, $3, $4, $5) AS ok', [
        f.uid,
        f.since,
        public_key,
        deadlineS,
        attested,
      ])
    )?.ok === true
  );
}

/** Records the nonce; false if the family already used it. Expired nonces of the family go in the same step. */
export async function takeProofNonce(db: DbInterface, f: Family, nonce: string, windowS: number): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_request_proof_nonce_take($1, $2, $3, $4) AS ok', [
        f.uid,
        f.since,
        nonce,
        windowS,
      ])
    )?.ok === true
  );
}

export async function cleanupProofNonces(db: DbInterface): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_request_proof_nonces_cleanup() AS n'))?.n ?? 0;
}
