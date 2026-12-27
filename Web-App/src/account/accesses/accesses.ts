/** The app accesses of an account in the settings: read and end one or
 * all others. The token cache would otherwise still apply briefly. */
import { createHash } from 'node:crypto';
import { notifyInBackground } from '../accountNotice';
import { emptyTokenCache } from '../deviceAuth';
import { sessionDigest, sessionDeadlines, sessionIdleMs, increaseSessionVersion } from '../session';
import { withAccessEnd } from './accessEnd';
import type { AccountContext } from '../context';

/** `request_bound`: the family signs every request with its device key; an unbound one works with the token
 * alone, which the owner should see before REQUEST_PROOF_REQUIRED_FROM ends it. `request_attested`: Android vouches
 * that the key cannot leave the device; null without a key. */
export async function accessesList(k: AccountContext, uid: number) {
  const [accesses, bound] = await Promise.all([k.accounts.accessesOfAccount(uid), k.devices.boundFamilies(uid)]);
  return accesses.map(a => {
    const attested = bound.get(new Date(a.created_at).toISOString());
    return { ...a, request_bound: attested !== undefined, request_attested: attested ?? null };
  });
}

/** The list names a session by a digest of its stored hash: not even the stored value leaves the server. */
const sessionId = (storedHash: string) =>
  createHash('sha256').update(`session-list:${storedHash}`).digest('hex').slice(0, 32);

/** The browser sessions for the device list. Last use is derived from the sliding idle deadline, which the
 * store pushes forward on use (at most every few minutes, sessionTouch.ts). `own` is req.sessionID. */
export async function browserSessions(k: AccountContext, uid: number, own: string | null) {
  const ownHash = own ? sessionDigest(own) : null;
  const idle = sessionIdleMs(k.config);
  const limits = sessionDeadlines(k.config);
  return (await k.accesses.sessionsOfAccount(uid)).map(r => {
    const signedIn = Number(r.signed_in_ms) || null;
    const expire = new Date(r.expire).getTime();
    const hardEnd = signedIn ? signedIn + (r.is_admin ? limits.adminMaxMs : limits.maxMs) : expire;
    return {
      session_id: sessionId(r.sid),
      device: r.device ?? '',
      // Every session gets its login time on the first request (sessionDeadline.ts); last use stands in.
      signed_in_at: new Date(signedIn ?? expire - idle).toISOString(),
      last_used: new Date(expire - idle).toISOString(),
      expires_at: new Date(Math.min(expire, hardEnd)).toISOString(),
      current: r.sid === ownHash,
    };
  });
}

/** Ends one foreign browser session. The version rises like on "end all others": a request of the ended
 * session that is still running and saves afterwards would otherwise write the row back. */
export async function endBrowserSession(k: AccountContext, uid: number, id: string, own: string | null) {
  const ownHash = own ? sessionDigest(own) : null;
  const r = await withAccessEnd(k, uid, async t => {
    const row = (await t.accesses.sessionsOfAccount(uid)).find(s => sessionId(s.sid) === id && s.sid !== ownHash);
    if (!row) return { deleted: 0, device: null, version: null };
    const version = await increaseSessionVersion(t, uid);
    return { deleted: await t.accesses.endSessionRow(uid, row.sid, version), device: row.device, version };
  });
  if (r.deleted) notifyInBackground(k, uid, 'session_ended', r.device ?? undefined);
  return r;
}

/** The owner learns about a foreign access by mail; the own one they ended themselves. */
export async function endAccess(k: AccountContext, uid: number, key: string, ownDevice: boolean): Promise<number> {
  const { count, label } = await k.accounts.deleteAccess(uid, key);
  if (count) {
    emptyTokenCache(k);
    if (!ownDevice) notifyInBackground(k, uid, 'access_ended', label ?? undefined);
  }
  return count;
}
