/** Remove an account permanently — the same flow for the administrator and for the own account. Log, row and sessions
 * fall in one transaction: if a session were left over, the deleted account would still be signed in. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../../infra/appPaths';
import * as repo from '../repository/accounts';
import { increaseSessionVersion } from '../session';
import { emptyTokenCache } from '../deviceAuth';
import { reportError } from '../../infra/error';
import { failDomain, notFound } from '../../infra/errorTexts';
import { inSystemContext } from '../../infra/accountContext';
import type { AccountContext } from '../context';

/** @param through the administrator who deletes; null if the account deletes itself */
export async function removeAccount(k: AccountContext, target: number, through: number | null): Promise<void> {
  // Always in the system frame: only the system role sees sessions and the copies made before migrations.
  const byOther = through !== null && through !== target;
  const remove = () =>
    k.transact(async t => {
      // Before deleting: afterwards the name for the log can no longer be determined.
      if (through !== null && byOther) await t.log.logEntry(through, target, 'account_deleted');
      const removed =
        through === null ? await t.accounts.deleteOwnAccount(target) : await t.accounts.deleteAccount(target, through);
      if (removed === repo.LAST_ADMIN || (!removed && through === null)) failDomain('conflict', 'last_admin');
      if (!removed) notFound('user_not_found_or_own');
      // user_sessions has no foreign key to users.
      await increaseSessionVersion(t, target);
      await t.accesses.deleteSessionsOfAccount(target);
    });
  await inSystemContext('kontenverwaltung', remove);
  // After committing: caches and neighbor processes should forget the account only once it is gone.
  emptyTokenCache(k);
  k.household.reportHouseholdChange();
  await removeAccountFiles(k, target);
}

/** Compensation instead of failure: the account is deleted, only its files are
 * still there. A job tries again until disk or permissions allow it. */
async function removeAccountFiles(k: AccountContext, target: number): Promise<'entfernt' | 'eingereiht'> {
  try {
    await deleteAccountFiles(target);
    return 'entfernt';
  } catch (e) {
    reportError(`account:files ${target}`, e);
    await k.jobQueue.enqueue(
      'account_files',
      { user_id: target },
      { key: `account_files:${target}`, maxAttempts: 10, afterSeconds: 60 },
    );
    return 'eingereiht';
  }
}

/** Own instructions and voucher PDFs belong to the account; left behind they would have no owner. */
export async function deleteAccountFiles(userId: number): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0) return;
  for (const kind of ['uploads', 'vouchers'])
    await fs.promises.rm(path.join(DATA_DIR, kind, String(userId)), { recursive: true, force: true });
}
