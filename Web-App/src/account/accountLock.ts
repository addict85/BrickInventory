/** The link "This wasn't me – lock the account" in the notices after which an intruder may hold
 * the account or a lasting access (accountNotice.ts, household linked); adminActions.ts redeems it. */
import { searchValue, sameSignature } from '../infra/secret';
import { failDomain } from '../infra/errorTexts';
import type { AccountContext } from './context';

/** As long as the e-mail "not me" link: the owner may read the mail only days later. */
const LOCK_DAYS = 7;
const signature = (uid: number, until: number) => searchValue('konto-sperren', `${uid}|${until}`);

/** Signed instead of stored: the mail goes out in the background, a row would outlive it. */
export function lockToken(k: AccountContext, uid: number): string {
  const until = Math.floor(k.clock.now() / 1000) + LOCK_DAYS * 86_400;
  return `${uid}.${until}.${signature(uid, until)}`;
}

/** @returns the account of a genuine, unexpired link that was not used before */
export async function lockTokenAccount(k: AccountContext, token: string): Promise<number> {
  const [u, t, sig = ''] = String(token).split('.');
  const uid = Number(u),
    until = Number(t);
  const expected = Number.isInteger(uid) && Number.isInteger(until) ? signature(uid, until) : '';
  const genuine = sameSignature(expected, sig);
  if (!genuine || until * 1000 <= k.clock.now()) failDomain('conflict', 'cancel_link_invalid');
  if ((await k.throttle.countAttempt(`konto-sperren-benutzt|${sig}`, LOCK_DAYS * 24 * 60)) > 1)
    failDomain('conflict', 'cancel_link_invalid');
  return uid;
}
