/** Currency applies per household; writing it touches every account in it, further than the row guard
 * reaches. In the system frame, so through the owner's functions of migration 0224, one household per call. */
import type { DbInterface } from '../../../db/database';

export async function storedCurrencyOf(tx: DbInterface, userId: number): Promise<string | null> {
  return (
    (await tx.get<{ value: string | null }>("SELECT sys_account_setting($1, 'currency') AS value", [userId]))?.value ??
    null
  );
}

/** Sub-accounts of the household that also hang off a main account outside, with a different currency. */
export async function sharedWithForeignMain(tx: DbInterface, userId: number, currency: string): Promise<number[]> {
  const rows = await tx.all<{ id: number }>('SELECT id FROM sys_household_currency_conflicts($1, $2) AS id', [
    userId,
    currency,
  ]);
  return rows.map(r => r.id);
}

export async function hasMainAccount(tx: DbInterface, userId: number): Promise<boolean> {
  return (await tx.get<{ yes: boolean }>('SELECT sys_household_is_sub($1) AS yes', [userId]))?.yes === true;
}

/** The account and every sub-account below it. */
export async function setCurrencyFor(tx: DbInterface, userId: number, currency: string): Promise<void> {
  await tx.get('SELECT sys_household_currency_put($1, $2)', [userId, currency]);
}
