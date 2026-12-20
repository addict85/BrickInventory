import type { DbInterface } from '../../../db/database';

/** Two counters in one go: accounts at all, and admins that still carry the start password from the log. */
export async function accountsStatus(db: DbInterface): Promise<{ existing: boolean; start_password: boolean }> {
  const r = await db.get<{ existing: boolean; start_password: boolean }>('SELECT * FROM sys_account_setup_status()');
  return { existing: r?.existing === true, start_password: r?.start_password === true };
}
