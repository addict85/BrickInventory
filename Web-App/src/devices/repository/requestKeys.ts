import type { DbInterface } from '../../../db/database';
import type { DevicesReadContract } from '../readContract';
import type { Family } from './deviceKeys';

export async function familyRequestKey(db: DbInterface, f: Family): Promise<string | null> {
  const row = await db.get<{ public_key: string }>(
    'SELECT public_key FROM request_keys WHERE user_id = $1 AND token_family = $2::timestamptz',
    [f.uid, f.since],
  );
  return row?.public_key ?? null;
}

/** The `since` of every family of the account with a request key, to the millisecond as Family carries it. */
export async function boundFamilies(db: DbInterface, uid: number): Promise<string[]> {
  const rows = await db.all<{ since: Date }>('SELECT token_family AS since FROM request_keys WHERE user_id = $1', [
    uid,
  ]);
  return rows.map(r => new Date(r.since).toISOString());
}

/** Living token families of every account without a request key: what REQUEST_PROOF_REQUIRED_FROM would end. */
export async function unboundFamilies(db: DbInterface, l: DevicesReadContract): Promise<number> {
  const r = await db.get<{ n: number }>(
    `SELECT count(*)::int AS n FROM (${l.liveFamiliesSql()}) f
      WHERE NOT EXISTS (SELECT 1 FROM request_keys r WHERE r.user_id = f.uid AND r.token_family = f.since)`,
  );
  return r?.n ?? 0;
}

/** Only for a living, young family and never over an existing key: a family stays bound to its first key.
 * Remnants of revoked families are dropped on the way.
 * @returns whether the row was written */
export async function createRequestKey(
  db: DbInterface,
  l: DevicesReadContract,
  f: Family,
  public_key: string,
  deadlineS: number,
): Promise<boolean> {
  await db.run(
    `DELETE FROM request_keys r WHERE r.user_id = $1 AND NOT ${l.familyAlive('r.user_id', 'r.token_family')}`,
    [f.uid],
  );
  return !!(await db.get<{ user_id: number }>(
    `INSERT INTO request_keys (user_id, token_family, public_key)
     SELECT $1, $2::timestamptz, $3 WHERE ${l.familyAlive('$1', '$2')} AND $2::timestamptz > NOW() - make_interval(secs => $4)
     ON CONFLICT (user_id, token_family) DO NOTHING
     RETURNING user_id`,
    [f.uid, f.since, public_key, deadlineS],
  ));
}

/** Records the nonce; false if the family already used it. Expired nonces of the family go in the same step,
 * so the table holds at most one time window per family. */
export async function takeProofNonce(db: DbInterface, f: Family, nonce: string, windowS: number): Promise<boolean> {
  return !!(await db.get<{ nonce: string }>(
    `WITH expired AS (
       DELETE FROM request_proof_nonces WHERE user_id = $1 AND token_family = $2::timestamptz AND expires_at <= NOW())
     INSERT INTO request_proof_nonces (user_id, token_family, nonce, expires_at)
     VALUES ($1, $2::timestamptz, $3, NOW() + make_interval(secs => $4))
     ON CONFLICT DO NOTHING RETURNING nonce`,
    [f.uid, f.since, nonce, windowS],
  ));
}

export async function cleanupProofNonces(db: DbInterface): Promise<number> {
  return (await db.run('DELETE FROM request_proof_nonces WHERE expires_at <= NOW()')).changes;
}
