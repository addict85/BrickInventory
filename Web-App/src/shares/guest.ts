/** The guest's side: request a code, confirm it, and find the share again by the guest session.
 * Every lookup goes by the hash of a secret; nothing here trusts an id from the request. */
import { failDomain } from '../infra/errorTexts';
import { throttleAddress } from '../infra/throttleAddress';
import { inSystemFrame } from '../infra/area';
import { GUEST_FRAME, type SharesContext } from './context';
import type { ShareRow } from './repository/shares';
import {
  ACCESS_LOG_KEEP,
  CODE_ATTEMPTS,
  CODE_TTL_MS,
  SECRET_FORMAT,
  SESSION_IDLE_MS,
  TOUCH_EVERY_MS,
  codeHash,
  newCode,
  newSecret,
  onlyViews,
  sameDigest,
  secretHash,
  shareStatus,
  type ShareView,
} from './rules';

export type GuestClient = 'web' | 'app';

/** What a request of a confirmed guest knows; `secret` goes to the database's proof only. */
export interface Guest {
  owner: number;
  share: number;
  secret: string;
  views: ShareView[];
  showPurchasePrices: boolean;
  ownerName: string;
  expiresAt: Date;
  client: GuestClient;
  /** This request renewed the session's last use (at most hourly); only then does it count as an open. */
  touched?: boolean;
}

// Codes per share and per address, the counters of src/throttle: a forwarded link cannot flood the
// invitee's mailbox, an address cannot try many links.
const OPEN_PER_SHARE = { max: 5, windowMin: 60 };
const OPEN_PER_ADDRESS = { max: 20, windowMin: 60 };
const CONFIRM_PER_ADDRESS = { max: 30, windowMin: 60 };

function refuseIfEnded(k: SharesContext, s: ShareRow): void {
  const status = shareStatus(s, k.clock.now());
  if (status === 'revoked') failDomain('gone', 'share_revoked');
  if (status === 'expired') failDomain('gone', 'share_expired');
}

export async function underLimit(k: SharesContext, key: string, l: { max: number; windowMin: number }) {
  const r = await k.throttle.countInWindow(key, l.windowMin);
  if (r.count > l.max) failDomain('too_many', 'too_many_requests', { minutes: r.waitMin });
}

export function guestInfo(g: Pick<Guest, 'ownerName' | 'views' | 'showPurchasePrices' | 'expiresAt'>) {
  return {
    owner_name: g.ownerName,
    views: g.views,
    show_purchase_prices: g.showPurchasePrices,
    expires_at: g.expiresAt,
  };
}

/** Never consumes anything and answers the same for an unknown token: a mail scanner or a guess
 * learns nothing. A known token of an ended share says so, its holder may know. */
export async function openShare(k: SharesContext, token: string, ip: string, client: GuestClient) {
  await underLimit(k, `share-open|${throttleAddress(ip)}`, OPEN_PER_ADDRESS);
  if (!SECRET_FORMAT.test(token)) return { sent: true as const };
  const s = await k.guestRepository.shareByToken(secretHash(token));
  if (!s) return { sent: true as const };
  refuseIfEnded(k, s);
  await underLimit(k, `share-open|share:${s.id}`, OPEN_PER_SHARE);
  const code = newCode();
  await k.guestRepository.putCode(s.id, codeHash(s.id, code), new Date(k.clock.now() + CODE_TTL_MS));
  await k.mail.mailShareCode({
    to: s.email,
    inviteeName: s.invitee_name,
    ownerName: s.owner_name,
    lang: s.language,
    code,
  });
  await inSystemFrame(k.db, GUEST_FRAME, () =>
    k.transact(t => t.guestRepository.logAccess(s.id, 'code_sent', client, ACCESS_LOG_KEEP)),
  );
  return { sent: true as const };
}

/** A wrong, used or expired code reads the same; after five tries the code is gone. */
export async function confirmShare(k: SharesContext, token: string, code: string, ip: string, client: GuestClient) {
  await underLimit(k, `share-confirm|${throttleAddress(ip)}`, CONFIRM_PER_ADDRESS);
  const s = SECRET_FORMAT.test(token) ? await k.guestRepository.shareByToken(secretHash(token)) : undefined;
  if (!s) failDomain('invalid', 'share_code_invalid');
  refuseIfEnded(k, s);
  const stored = await k.guestRepository.attemptCode(s.id);
  const fresh = stored && new Date(stored.expires_at).getTime() > k.clock.now() && stored.attempts <= CODE_ATTEMPTS;
  if (!stored || !fresh || !sameDigest(stored.code_hash, codeHash(s.id, String(code)))) {
    if (stored && (!fresh || stored.attempts >= CODE_ATTEMPTS)) await k.guestRepository.dropCode(s.id);
    failDomain('invalid', 'share_code_invalid');
  }
  const secret = newSecret();
  await inSystemFrame(k.db, GUEST_FRAME, () =>
    k.transact(async t => {
      await t.guestRepository.dropCode(s.id);
      await t.guestRepository.insertSession(secretHash(secret), s.id, client);
      await t.guestRepository.logAccess(s.id, 'confirmed', client, ACCESS_LOG_KEEP);
    }),
  );
  return { secret, guest: asGuest(s, secret, client) };
}

function asGuest(s: ShareRow, secret: string, client: GuestClient): Guest {
  return {
    owner: s.user_id,
    share: s.id,
    secret,
    views: onlyViews(s.views),
    showPurchasePrices: s.show_purchase_prices,
    ownerName: s.owner_name,
    expiresAt: new Date(s.expires_at),
    client,
  };
}

/** The guard's check per request; revoked and expired end at once (410), an unknown session is 401. */
export async function guestSession(k: SharesContext, secret: string | null): Promise<Guest> {
  if (!secret || !SECRET_FORMAT.test(secret)) failDomain('not_signed_in', 'share_session_invalid');
  const hash = secretHash(secret);
  const s = await k.guestRepository.sessionByHash(hash);
  if (!s || new Date(s.last_used_at).getTime() <= k.clock.now() - SESSION_IDLE_MS)
    failDomain('not_signed_in', 'share_session_invalid');
  refuseIfEnded(k, s);
  // A deactivated owner ends the share as the database's proof does; 410 instead of empty lists.
  if (!s.owner_active) failDomain('gone', 'share_revoked');
  const touched = new Date(s.last_used_at).getTime() < k.clock.now() - TOUCH_EVERY_MS;
  if (touched) await k.guestRepository.touchSession(hash);
  return { ...asGuest(s, secret, s.client === 'app' ? 'app' : 'web'), touched };
}

/** The page or app opened the share: the owner sees when it was last looked at. At most once per
 * session and hour, so a guest cannot flood the owner's log with reads. */
export async function noteOpened(k: SharesContext, g: Guest): Promise<void> {
  if (!g.touched) return;
  await inSystemFrame(k.db, GUEST_FRAME, () =>
    k.transact(t => t.guestRepository.logAccess(g.share, 'opened', g.client, ACCESS_LOG_KEEP)),
  );
}

export async function endGuestSession(k: SharesContext, secret: string | null): Promise<void> {
  if (secret && SECRET_FORMAT.test(secret)) await k.guestRepository.deleteSession(secretHash(secret));
}
