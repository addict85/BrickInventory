/** End sessions and accesses of an account when something about its protection changes. */
import { increaseSessionVersion, listenOnSessionVersion, forgetSessionVersion } from './sessionVersion';
import { tokenDigest, ACCESSES_AT_MOST } from './deviceToken';
import { sessionDigest } from './sessionStore';
import { listenOnTokenRevocation, emptyTokenCache } from './tokenCache';
import { inSystemContext } from '../infra/accountContext';
import { inSystemFrame } from '../infra/area';
import type { AccountContext } from './context';

/** Token cache and session versions of this process follow the revocations of the others (NOTIFY). */
export function listenOnRevocation(k: AccountContext): void {
  listenOnTokenRevocation(k);
  listenOnSessionVersion(k);
}

/** `own` is the plaintext id (req.sessionID); the table holds the hash. Without an id
 * (a store without ids, as in tests) there is no own row to spare: nothing falls. */
export function limitSessions(k: AccountContext, userId: number, own: string | undefined): Promise<number> {
  if (!own) return Promise.resolve(0);
  return k.accesses.capSessions(userId, sessionDigest(own), ACCESSES_AT_MOST - 1);
}

/** In user_sessions, where the session store really lives. */
export async function endAllSessions(k: AccountContext, userId: number): Promise<void> {
  await increaseSessionVersion(k, userId);
  await k.accesses.deleteSessionsOfAccount(userId);
}

/** A transaction over credentials in the system frame (login looks for them before there is
 * an account). Inside a running one only if that itself runs in the system frame. */
export function accessTransaction<T>(k: AccountContext, fn: (t: AccountContext) => Promise<T>): Promise<T> {
  return inSystemFrame(k.db, 'zugangsdaten', () => k.transact(fn));
}

/** Password, accesses and passkeys together, in the system frame (also without login: forgotten password). The caches
 * clear once more after the COMMIT, because a request in between may have picked up the old state again. */
export async function withAccessEnd<T>(
  k: AccountContext,
  account: number | ((r: T) => number | null),
  fn: (t: AccountContext) => Promise<T>,
): Promise<T> {
  const r = await inSystemContext('access-end', () => k.transact(fn, { repeatAtConflict: true }));
  emptyTokenCache(k);
  const uid = typeof account === 'function' ? account(r) : account;
  if (uid) forgetSessionVersion(k, uid);
  return r;
}

/** All sessions except the own, with `accesses` also the app accesses except the own.
 * The caller writes the new version into the session that stays. */
export async function endOther(
  k: AccountContext,
  uid: number,
  o: { session: string | null; token: string | null; accesses: boolean },
): Promise<{ sessions: number; accesses: number; version: number }> {
  return withAccessEnd(k, uid, async t => {
    const accesses = o.accesses ? await t.accounts.deleteOtherAccesses(uid, o.token ? tokenDigest(o.token) : null) : 0;
    const version = await increaseSessionVersion(t, uid);
    const sessions = await t.accounts.deleteOtherSessions(uid, o.session ? sessionDigest(o.session) : '', version);
    return { sessions, accesses, version };
  });
}
