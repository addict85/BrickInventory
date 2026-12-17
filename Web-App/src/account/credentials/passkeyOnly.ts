import type { AccountContext } from '../context';

/** „Nur Passkey“ applies only while the account has a passkey: without one the password stays the way back
 * in (after the last passkey was removed or revoked by the lock). Both queries run every time, also for
 * id 0 at an unknown name, so the sign-in takes the same time either way. */
export async function passkeyOnlyActive(k: AccountContext, uid: number): Promise<boolean> {
  const chosen = await k.accesses.passkeyOnlyChoice(uid);
  const hasPasskey = await k.factors.hasPasskeys(uid);
  return chosen && hasPasskey;
}
