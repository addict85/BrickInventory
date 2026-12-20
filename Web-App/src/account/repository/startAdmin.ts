import type { DbInterface } from '../../../db/database';

export async function accountsPresent(db: DbInterface): Promise<boolean> {
  return (await db.get<{ existing: boolean }>('SELECT existing FROM sys_account_setup_status()'))?.existing === true;
}

export async function openStartPassword(db: DbInterface): Promise<boolean> {
  return (
    (await db.get<{ start_password: boolean }>('SELECT start_password FROM sys_account_setup_status()'))
      ?.start_password === true
  );
}

/** Only into an empty installation: the owner's function refuses a second first administrator. */
export async function createAdmin(db: DbInterface, hash: string, startPassword: boolean): Promise<void> {
  await db.get('SELECT sys_account_create_first_admin($1, $2)', [hash, startPassword]);
}
