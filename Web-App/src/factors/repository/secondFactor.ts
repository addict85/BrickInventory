import type { DbInterface } from '../../../db/database';

/** The secret is kept encrypted. */

export async function replaceCodes(tx: DbInterface, uid: number, hashes: string[]): Promise<void> {
  await tx.run('DELETE FROM second_factor_codes WHERE user_id = $1', [uid]);
  for (const h of hashes)
    await tx.run('INSERT INTO second_factor_codes (user_id, code_hash) VALUES ($1, $2)', [uid, h]);
}

// Before sign-in and for an admin the system role reaches the factor only through functions (0171): one
// account per call, never the table.

export async function readActive(db: DbInterface, uid: number): Promise<boolean> {
  const r = await db.get<{ active: boolean }>('SELECT factor_active($1) AS active', [uid]);
  return r?.active === true;
}

/** The accounts with an active factor, for the admin's account list. */
export async function withActiveFactor(db: DbInterface, ids: number[]): Promise<Set<number>> {
  const row = await db.all<{ user_id: number }>('SELECT factors_active($1::int[]) AS user_id', [ids]);
  return new Set(row.map(r => r.user_id));
}

export async function factorStatus(db: DbInterface, uid: number): Promise<{ active: boolean; remaining: number }> {
  const r = await db.get<{ active: boolean; remaining: number }>(
    `SELECT COALESCE((SELECT active FROM second_factor WHERE user_id = $1), FALSE) AS active,
            (SELECT COUNT(*)::int FROM second_factor_codes WHERE user_id = $1 AND consumed_at IS NULL) AS remaining`,
    [uid],
  );
  return { active: r?.active === true, remaining: Number(r?.remaining ?? 0) };
}

/** An active factor is never overwritten. */
export async function createSecret(db: DbInterface, uid: number, encrypted: string | null): Promise<boolean> {
  const r = await db.run(
    `INSERT INTO second_factor (user_id, secret) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = 0, created_at = NOW()
       WHERE second_factor.active = FALSE`,
    [uid, encrypted],
  );
  return (r.changes ?? 0) > 0;
}

export function lockUnconfirmedSecret(tx: DbInterface, uid: number) {
  return tx.get<{ secret: string }>(
    'SELECT secret FROM second_factor WHERE user_id = $1 AND active = FALSE FOR UPDATE',
    [uid],
  );
}

export async function activate(tx: DbInterface, uid: number, step: number): Promise<void> {
  await tx.run('UPDATE second_factor SET active = TRUE, last_step = $2 WHERE user_id = $1', [uid, step]);
}

export async function activeSecret(db: DbInterface, uid: number): Promise<{ secret: string } | undefined> {
  const r = await db.get<{ secret: string | null }>('SELECT factor_secret($1) AS secret', [uid]);
  return r?.secret ? { secret: r.secret } : undefined;
}

/** The condition sits in the UPDATE itself: two simultaneous logins do not both succeed. */
export async function consumeStep(db: DbInterface, uid: number, step: number): Promise<boolean> {
  const r = await db.get<{ ok: boolean }>('SELECT factor_consume_step($1, $2) AS ok', [uid, step]);
  return r?.ok === true;
}

export async function consumeCode(db: DbInterface, uid: number, hash: string): Promise<boolean> {
  const r = await db.get<{ ok: boolean }>('SELECT factor_consume_code($1, $2) AS ok', [uid, hash]);
  return r?.ok === true;
}

/** Codes and factor together: in the caller's transaction (src/factors/secondFactor.ts, disable). */
export async function remove(tx: DbInterface, uid: number): Promise<void> {
  await tx.get('SELECT factor_remove($1)', [uid]);
}
