/** The guest's side: request a code, confirm it, and find the share again by the guest session.
 * Every lookup goes by the hash of a secret; nothing here trusts an id from the request. */
import { failDomain } from '../infra/errorTexts';
import { proofOrigin, proofSignatureHolds, readRequestKey, type Proof } from '../devices';
import { throttleAddress } from '../infra/throttleAddress';
import { inSystemFrame } from '../infra/area';
import { GUEST_FRAME, type SharesContext } from './context';
import type { ShareRow } from './repository/shares';
import {
  ACCESS_LOG_KEEP,
  CODE_ATTEMPTS,
  CODE_TTL_MS,
  PROOF_NONCE_MIN,
  SECRET_FORMAT,
  SESSION_IDLE_MS,
  TOUCH_EVERY_MS,
  UNBOUND_IDLE_MS,
  codeHash,
  newCode,
  newSecret,
  onlyViews,
  pricesShown,
  sameDigest,
  secretHash,
  shareStatus,
  type ShareView,
} from './rules';

type GuestClient = 'web' | 'app';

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

/** What a guest request says about itself, for the device key's signature (X-Request-Proof). */
export interface GuestRequestFacts {
  method: string;
  /** Path and query as on the request line. */
  target: string;
  /** Trimmed and lower-cased, '' without one. */
  contentType: string;
  proof: Proof | 'malformed' | null;
}

// Codes per share and per address, the counters of src/throttle: a forwarded link cannot flood the
// invitee's mailbox, an address cannot try many links.
const OPEN_PER_SHARE = { max: 5, windowMin: 60 };
const OPEN_PER_ADDRESS = { max: 20, windowMin: 60 };
const CONFIRM_PER_ADDRESS = { max: 30, windowMin: 60 };
// Of one share, an address that never had the right code gets less than all codes of an hour and less than the tries
// of one code (CODE_ATTEMPTS, CODE_TTL_MS): whoever has the forwarded link but not the mailbox could otherwise keep
// the invited person out for as long as he likes.
const OPEN_PER_SHARE_AND_ADDRESS = { max: 3, windowMin: 60 };
const CONFIRM_PER_SHARE_AND_ADDRESS = { max: 4, windowMin: 15 };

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
  await underLimit(k, `share-open|share:${s.id}|${throttleAddress(ip)}`, OPEN_PER_SHARE_AND_ADDRESS);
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
export async function confirmShare(
  k: SharesContext,
  token: string,
  code: string,
  ip: string,
  client: GuestClient,
  requestKey?: string,
) {
  await underLimit(k, `share-confirm|${throttleAddress(ip)}`, CONFIRM_PER_ADDRESS);
  // Only an app signs; a key that is no P-256 public key would bind the session to nothing that can sign.
  if (requestKey !== undefined && (client !== 'app' || !readRequestKey(requestKey)))
    failDomain('invalid', 'value_invalid');
  if (client === 'app' && requestKey === undefined && proofRequired(k))
    failDomain('not_signed_in', 'request_proof_required');
  const s = SECRET_FORMAT.test(token) ? await k.guestRepository.shareByToken(secretHash(token)) : undefined;
  if (!s) failDomain('invalid', 'share_code_invalid');
  refuseIfEnded(k, s);
  await underLimit(k, `share-confirm|share:${s.id}|${throttleAddress(ip)}`, CONFIRM_PER_SHARE_AND_ADDRESS);
  const stored = await k.guestRepository.attemptCode(s.id);
  const fresh = stored && new Date(stored.expires_at).getTime() > k.clock.now() && stored.attempts <= CODE_ATTEMPTS;
  if (!stored || !fresh || !sameDigest(stored.code_hash, codeHash(s.id, String(code)))) {
    if (stored && (!fresh || stored.attempts >= CODE_ATTEMPTS)) await k.guestRepository.dropCode(s.id);
    failDomain('invalid', 'share_code_invalid');
  }
  for (const step of ['open', 'confirm'])
    await k.throttle.forgetCounter(`share-${step}|share:${s.id}|${throttleAddress(ip)}`);
  const secret = newSecret();
  await inSystemFrame(k.db, GUEST_FRAME, () =>
    k.transact(async t => {
      // The first app to confirm owns the share; any other device or the browser needs a new link (resend).
      const bound = await t.guestRepository.claimShare(s.id, client === 'app' ? (requestKey ?? null) : null);
      if (bound !== null && bound !== (requestKey ?? null)) failDomain('forbidden', 'share_bound_elsewhere');
      await t.guestRepository.dropCode(s.id);
      // The owner may have sent a new link since the look-up above; that ended this one.
      const link = { id: s.id, tokenHash: secretHash(token) };
      if (!(await t.guestRepository.insertSession(secretHash(secret), link, client, requestKey ?? null)))
        failDomain('invalid', 'share_code_invalid');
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
    showPurchasePrices: pricesShown(s.views, s.show_purchase_prices),
    ownerName: s.owner_name,
    expiresAt: new Date(s.expires_at),
    client,
  };
}

/** From the operator's date (REQUEST_PROOF_REQUIRED_FROM) an app guest needs a device key, as an app token does. */
function proofRequired(k: SharesContext): boolean {
  const from = k.config.requestProofRequiredFrom;
  return !!from && k.clock.now() >= from.getTime();
}

/** A bound session needs its device's signature on every request; the nonce is kept only after a valid signature,
 * so a forged proof cannot burn the device's nonces. The token digest is the session hash (SHA-256 hex). */
async function requireProof(k: SharesContext, key: string, hash: string, r: GuestRequestFacts | undefined) {
  const p = r?.proof ?? null;
  if (!r || p === null) failDomain('not_signed_in', 'request_proof_required');
  const { method, target, contentType } = r;
  const signed = { method, target, tokenDigest: hash, contentType, origin: proofOrigin(k) };
  if (p === 'malformed' || !proofSignatureHolds(key, signed, p, k.clock.now() / 1000))
    failDomain('not_signed_in', 'request_proof_invalid');
  const n = await k.throttle.countInWindow(`share-proof|${hash}|${p.nonce}`, PROOF_NONCE_MIN);
  if (n.count > 1) failDomain('not_signed_in', 'request_proof_invalid');
}

/** The guard's check per request; revoked and expired end at once (410), an unknown session is 401. An app session
 * without a device key ends after a shorter idle time and, from the operator's date, at once. */
export async function guestSession(k: SharesContext, secret: string | null, r?: GuestRequestFacts): Promise<Guest> {
  if (!secret || !SECRET_FORMAT.test(secret)) failDomain('not_signed_in', 'share_session_invalid');
  const hash = secretHash(secret);
  const s = await k.guestRepository.sessionByHash(hash);
  const unbound = s?.client === 'app' && !s.request_key;
  const idle = unbound ? UNBOUND_IDLE_MS : SESSION_IDLE_MS;
  if (!s || new Date(s.last_used_at).getTime() <= k.clock.now() - idle)
    failDomain('not_signed_in', 'share_session_invalid');
  if (unbound && proofRequired(k)) failDomain('not_signed_in', 'request_proof_required');
  refuseIfEnded(k, s);
  if (s.request_key) await requireProof(k, s.request_key, hash, r);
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
