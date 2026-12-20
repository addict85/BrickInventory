import type { DbInterface } from '../../../db/database';
import { requestSecret } from '../../infra/accountContext';

export type TakeoverKind = 'password' | 'second_factor' | 'deactivate' | 'revoke_role' | 'delete';
export interface Takeover {
  target_id: number;
  type: TakeoverKind;
  initiated_by: number;
  password_hash: string | null;
}

export async function scheduleTermination(
  db: DbInterface,
  u: Takeover,
  hours: number,
  abortHash: string,
): Promise<Date> {
  const r = await db.get<{ effective_at: Date }>(
    'SELECT sys_takeover_schedule($1, $2, $3, $4, $5, $6, $7) AS effective_at',
    [requestSecret(), u.target_id, u.type, u.initiated_by, u.password_hash, hours, abortHash],
  );
  return r!.effective_at;
}

/** Whoever just lost the role still counts as admin: otherwise one would revoke it first and then take over immediately. */
export async function adminOrJustBeen(db: DbInterface, target: number, hours: number): Promise<boolean> {
  const r = await db.get<{ yes: boolean }>('SELECT sys_takeover_admin_or_recent($1, $2) AS yes', [target, hours]);
  return r?.yes === true;
}

/** Jobs service only (cleanup): its system role holds the table; the web system role has no function
 * for it, so it cannot consume announcements early. Due and still backed by the admin who announced it. Not password and factor if the
 * target has been deactivated since or is being deactivated now: it could no longer log in to cancel. */
export async function takeDue(db: DbInterface): Promise<{ valid: Takeover[]; discarded: number }> {
  const route = await db.all<Takeover & { valid: boolean }>(
    `WITH weg AS (DELETE FROM admin_takeovers WHERE effective_at <= NOW() RETURNING *)
     SELECT w.target_id, w.type, w.initiated_by, w.password_hash,
       EXISTS (SELECT 1 FROM users d WHERE d.id = w.initiated_by AND d.is_admin AND d.is_active)
       AND (w.type NOT IN ('password', 'second_factor') OR NOT (
         EXISTS (SELECT 1 FROM admin_log p WHERE p.target_id = w.target_id
                   AND p.action = 'account_deactivated' AND p.occurred_at >= w.created_at)
         OR EXISTS (SELECT 1 FROM weg x WHERE x.target_id = w.target_id AND x.type = 'deactivate'))) AS valid
       FROM weg w`,
  );
  return { valid: route.filter(row => row.valid), discarded: route.filter(row => !row.valid).length };
}

export async function abortTakeovers(db: DbInterface, target: number): Promise<TakeoverKind[]> {
  const r = await db.all<{ type: TakeoverKind }>('SELECT type FROM sys_takeovers_abort($1) AS type', [target]);
  return r.map(row => row.type);
}

/** Only the rows the given administrator announced. */
export async function withdrawTakeovers(db: DbInterface, target: number, initiatedBy: number): Promise<TakeoverKind[]> {
  const r = await db.all<{ type: TakeoverKind }>('SELECT type FROM sys_takeovers_withdraw($1, $2) AS type', [
    target,
    initiatedBy,
  ]);
  return r.map(row => row.type);
}

/** The target for the link from the mail; the link works once because cancelling deletes the rows. */
export async function targetToAbort(db: DbInterface, abortHash: string): Promise<number | null> {
  const r = await db.get<{ target_id: number | null }>('SELECT sys_takeover_target_by_cancel($1) AS target_id', [
    abortHash,
  ]);
  return r?.target_id ?? null;
}

/** Administrators only: the function checks the request's secret itself. */
export function announced(db: DbInterface) {
  return db.all<{ target_id: number; type: TakeoverKind; effective_at: Date }>(
    'SELECT * FROM sys_takeovers_announced($1)',
    [requestSecret()],
  );
}
