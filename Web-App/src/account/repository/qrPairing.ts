import type { DbInterface } from '../../../db/database';

type QrState = 'open' | 'waiting' | 'confirmed' | 'collected' | 'rejected' | 'expired';

export interface QrRow {
  id: number;
  user_id: number;
  token_days: number | null;
  device: string | null;
  ip_range: string | null;
  code_hash: string | null;
  state: QrState;
}

const STATE = `CASE WHEN rejected_at IS NOT NULL THEN 'rejected' WHEN picked_up_at IS NOT NULL THEN 'collected'
  WHEN expires_at <= NOW() THEN 'expired' WHEN confirmed_at IS NOT NULL THEN 'confirmed'
  WHEN used_at IS NOT NULL THEN 'waiting' ELSE 'open' END`;
const COLUMNS = `id::int AS id, user_id, token_days, device AS device, ip_range, code_hash, ${STATE} AS state`;

export async function cleanQrPairingsOn(db: DbInterface): Promise<void> {
  await db.get('SELECT sys_qr_cleanup()');
}

/** @returns null if `atMost` pairings are already open */
export async function createQrPairing(
  db: DbInterface,
  hash: string,
  uid: number,
  until: Date,
  days: number | null,
  atMost: number,
): Promise<number | null> {
  const row = await db.get<{ id: number | null }>('SELECT sys_qr_create($1, $2, $3, $4, $5) AS id', [
    hash,
    uid,
    until,
    days,
    atMost,
  ]);
  return row?.id ?? null;
}

/** Atomic: only the first scan registers its device; the deadline restarts for the confirmation. */
export function report(
  db: DbInterface,
  hash: string,
  a: { pickup: string; codeHash: string; device: string; ipArea: string | null; deadlineS: number },
): Promise<QrRow | undefined> {
  return db.get<QrRow>('SELECT * FROM sys_qr_report($1, $2, $3, $4, $5, $6)', [
    hash,
    a.pickup,
    a.codeHash,
    a.device,
    a.ipArea,
    a.deadlineS,
  ]);
}

export function afterPickup(db: DbInterface, pickup: string): Promise<QrRow | undefined> {
  return db.get<QrRow>('SELECT * FROM sys_qr_by_pickup($1)', [pickup]);
}

/** The signed-in account reads its own pairing under row security; everything else above and below goes
 * through the owner's functions (0222), because the scanning device has no account yet. */
export function qrPairingOfAccount(db: DbInterface, id: number, uid: number): Promise<QrRow | undefined> {
  return db.get<QrRow>(`SELECT ${COLUMNS} FROM qr_login_tokens WHERE id = $1 AND user_id = $2`, [id, uid]);
}

/** Only from "confirmed": two concurrent pickups do not get two tokens. */
export async function markPickedUp(db: DbInterface, id: number): Promise<boolean> {
  return (await db.get<{ ok: boolean }>('SELECT sys_qr_picked_up($1) AS ok', [id]))?.ok === true;
}

export async function markConfirmed(db: DbInterface, id: number): Promise<boolean> {
  return (await db.get<{ ok: boolean }>('SELECT sys_qr_confirmed($1) AS ok', [id]))?.ok === true;
}

/** Counts one confirmation, right or wrong. @returns its number, so concurrent tries each get their own */
export async function countQrAttempt(db: DbInterface, id: number): Promise<number> {
  return (await db.get<{ n: number | null }>('SELECT sys_qr_failed_attempt($1) AS n', [id]))?.n ?? 0;
}

export async function markRejected(db: DbInterface, id: number): Promise<void> {
  await db.get('SELECT sys_qr_rejected($1)', [id]);
}
