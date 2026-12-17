/** The first account of a new installation. The same password rule applies as
 * for every other account; a weak ADMIN_PASSWORD is replaced by a random one
 * that must be changed at first login. */
import { log } from '../../infra/log';
import crypto from 'node:crypto';
import { passwordLack } from '../credentials/passwordRule';
import { removeStartPassword, writeStartPassword } from '../credentials/startPassword';
import { hashPasswordImmediately } from '../credentials/passwordHash';
import type { AccountContext } from '../context';

export async function createStartAdmin(k: AccountContext): Promise<void> {
  if (await k.startAdmin.accountsPresent()) {
    if (!(await k.startAdmin.openStartPassword())) removeStartPassword();
    return;
  }
  const envPassword = k.config.adminPassword;
  const lack = envPassword !== '' ? passwordLack(envPassword, 'admin') : null;
  if (lack) log.warn(`⚠️  [start] ADMIN_PASSWORD is not used (${lack}); a random start password applies.`);
  const fromEnvironment = envPassword !== '' && !lack;
  const password = fromEnvironment ? envPassword : crypto.randomBytes(15).toString('base64url'); // 20 characters, URL-safe
  // Before creating: if the file is not writable, startup aborts instead of
  // leaving behind an account with a password nobody knows.
  const file = fromEnvironment ? null : writeStartPassword('admin', password);
  // Same cost as every account: with less, a failed attempt against "admin" would answer measurably faster.
  const hash = hashPasswordImmediately(password);
  await k.startAdmin.createAdmin(hash, !fromEnvironment);
  if (!file) log.info('✅ First administrator account created (password from ADMIN_PASSWORD).');
  else
    log.info(
      `✅ First administrator account created. The start password is in ${file} (readable by the service only); ` +
        'the file disappears with the first password change.',
    );
}
