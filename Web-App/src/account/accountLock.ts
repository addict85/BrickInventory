/** "This wasn't me" in the mail after a password change or a disabled second factor: one click
 * locks the account until the owner resets the password by mail. */
import crypto from 'node:crypto';
import { searchValue } from '../infra/secret';
import { failDomain } from '../infra/errorTexts';
import { hashPassword } from './passwordHash';
import { withAccessEnd } from './accessEnd';
import { endAccesses } from './accounts';
import { hintInBackground } from './accountNotice';
import { rememberAdminAction } from './adminLog';
import type { AccountContext } from './context';

/** As long as the e-mail "not me" link: the owner may read the mail only days later. */
const LOCK_DAYS = 7;
const signature = (uid: number, until: number) => searchValue('konto-sperren', `${uid}|${until}`);

/** Signed instead of stored: the mail goes out in the background, a row would outlive it. */
export function lockToken(k: AccountContext, uid: number): string {
  const until = Math.floor(k.clock.now() / 1000) + LOCK_DAYS * 86_400;
  return `${uid}.${until}.${signature(uid, until)}`;
}

/** Whoever changed the password knows it: it becomes unknown to everyone, so only "forgot
 * password" (the owner's mailbox) opens the account again. Valid once. */
export async function lockAccount(k: AccountContext, token: string): Promise<void> {
  const [u, t, sig = ''] = String(token).split('.');
  const uid = Number(u),
    until = Number(t);
  const expected = Number.isInteger(uid) && Number.isInteger(until) ? signature(uid, until) : '';
  const genuine = expected.length === sig.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  if (!genuine || until * 1000 <= k.clock.now()) failDomain('conflict', 'cancel_link_invalid');
  if ((await k.throttle.countAttempt(`konto-sperren-benutzt|${sig}`, LOCK_DAYS * 24 * 60)) > 1)
    failDomain('conflict', 'cancel_link_invalid');
  const unknown = await hashPassword(crypto.randomBytes(32).toString('base64url'));
  const locked = await withAccessEnd(k, uid, async x => {
    if (!(await x.accounts.setPasswordHash(uid, unknown))) return false;
    await endAccesses(x, uid);
    await x.factors.revokePasskeys(uid);
    await x.accounts.discardPendingAddress(uid);
    await rememberAdminAction(x, uid, uid, 'account_locked');
    return true;
  });
  if (!locked) failDomain('conflict', 'cancel_link_invalid');
  hintInBackground(k, uid, 'account_locked');
}
