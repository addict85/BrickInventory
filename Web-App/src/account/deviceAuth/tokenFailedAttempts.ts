/** Unknown bearer tokens cost queries before apiThrottle knows an account. Counted in the database and the lock
 * read from there, so every web process refuses an address as soon as any one counted it over the limit; the map
 * only spares the read while a lock is known. Replaced tokens of a family do not count (reuse detection). */
import { throttleAddress } from '../../infra/throttleAddress';
import { countRequest } from '../credentials';
import { reportError } from '../../infra/error';
import type { AccountContext } from '../context';
import { processWide } from '../../infra/processWide';

/** @internal only tests read it */
export const FAILED_ATTEMPT_WINDOW_MS = 60_000;
/** @internal only tests read it */
export const FAILED_ATTEMPT_MAX = 60;
const BUCKET = 'token-fehlversuch';

/** Address → end of the lock, only as a shortcut: count and lock are read from the database. */
const locked = () => processWide('tokenLock', () => new Map<string, number>());

function rememberLock(ip: string, now: number, waitMin: number): void {
  const lockedUntil = locked();
  lockedUntil.set(throttleAddress(ip), now + Math.min(waitMin * 60_000, FAILED_ATTEMPT_WINDOW_MS));
  if (lockedUntil.size > 5000) for (const [k, until] of lockedUntil) if (until <= now) lockedUntil.delete(k);
}

export async function countFailedAttempt(k: AccountContext, ip: string | null | undefined, now: number): Promise<void> {
  if (!ip) return;
  const st = await countRequest(k, BUCKET, ip, FAILED_ATTEMPT_WINDOW_MS);
  if (st.count > FAILED_ATTEMPT_MAX) rememberLock(ip, now, st.waitMin);
}

/** The known lock first; otherwise the shared count, which another process may have pushed over the limit. */
export async function tooManyFailedAttempts(
  k: AccountContext,
  ip: string | null | undefined,
  now: number,
): Promise<boolean> {
  if (!ip) return false;
  const until = locked().get(throttleAddress(ip));
  if (until !== undefined && now < until) return true;
  const st = await k.throttle.counterState(`${BUCKET}|${throttleAddress(ip)}`, FAILED_ATTEMPT_WINDOW_MS / 60_000);
  if (!st || st.count <= FAILED_ATTEMPT_MAX) return false;
  rememberLock(ip, now, st.waitMin);
  return true;
}

/** Only this process's shortcut; another process has its own.
 * @internal only tests read it */
export function forgetLockInProcess(): void {
  locked().clear();
}

/** @internal only tests read it */
export async function forgetFailedAttempts(k: AccountContext): Promise<void> {
  locked().clear();
  await k.throttle
    .forgetCounter(BUCKET, { alsoBelow: true })
    .catch((e: unknown) => reportError('token-failure:forget', e));
}
