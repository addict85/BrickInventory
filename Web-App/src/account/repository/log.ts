/**
 * Log of admin actions on other accounts (migration 0049).
 */
import { log } from '../../infra/log';
import { requestSecret } from '../../infra/accountContext';
import type { DbInterface } from '../../../db/database';

export type AdminAction =
  | 'account_created'
  | 'password_set'
  | 'second_factor_removed'
  | 'admin_appointed'
  | 'admin_revoked'
  | 'account_deleted'
  | 'account_deactivated'
  | 'account_reactivated'
  | 'account_unlocked'
  | 'settings_changed'
  | 'voucher_plaintext'
  | 'voucher_pdf'
  | 'voucher_export'
  | 'takeover_announced'
  | 'takeover_cancelled'
  | 'account_locked'
  | 'new_device_unmailed';

/** Call before deleting — afterwards the name can no longer be determined. */
export async function logEntry(
  db: DbInterface,
  adminId: number,
  targetId: number,
  action: AdminAction,
  details: string | null = null,
): Promise<void> {
  await db.get('SELECT sys_admin_log_write($1, $2, $3, $4)', [adminId, targetId, action, details]);
  log.info(`[admin] account ${adminId}: ${action} for account ${targetId}`);
}

/** Administrators only: the function checks the request's secret itself. */
export async function lastEntries(db: DbInterface, count = 200) {
  return db.all<{
    id: number;
    occurred_at: Date;
    action: string;
    details: string | null;
    target_id: number | null;
    target_name: string | null;
    admin_id: number | null;
    admin_name: string | null;
  }>('SELECT * FROM sys_admin_log_entries($1, $2)', [requestSecret(), count]);
}

/** No app role has UPDATE and DELETE (0117): the retention period (one year) and the rule are fixed in
 * the owner's function. */
export async function cleanLogOn(db: DbInterface): Promise<number> {
  return (await db.get<{ n: number }>('SELECT admin_log_cleanup() AS n'))?.n ?? 0;
}
