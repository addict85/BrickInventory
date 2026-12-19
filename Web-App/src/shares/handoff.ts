/** The guest page hands a share to the app without putting the token into the app link: a custom scheme can be
 * caught by any app, so the link carries only a sealed, short-lived handle that the server takes back once. */
import { failDomain } from '../infra/errorTexts';
import type { Clock } from '../infra/clock';
import { decryptCookie, encryptCookie } from '../infra/secret';
import { throttleAddress } from '../infra/throttleAddress';
import type { ThrottleServices } from '../throttle';
import { SECRET_FORMAT, secretHash } from './rules';

interface HandoffDependencies {
  clock: Clock;
  throttle: ThrottleServices;
}

const PURPOSE = 'share-handoff';
const HANDOFF_TTL_MS = 2 * 60_000;
const HANDOFF_PER_ADDRESS = { max: 30, windowMin: 60 };

async function underLimit(d: HandoffDependencies, key: string) {
  const r = await d.throttle.countInWindow(key, HANDOFF_PER_ADDRESS.windowMin);
  if (r.count > HANDOFF_PER_ADDRESS.max) failDomain('too_many', 'too_many_requests', { minutes: r.waitMin });
}

/** Sealed with the data key and bound to its purpose: no row to store, and only this server can open it. */
export async function handoffShare(d: HandoffDependencies, token: string, ip: string) {
  await underLimit(d, `share-handoff|${throttleAddress(ip)}`);
  if (!SECRET_FORMAT.test(token)) failDomain('invalid', 'value_invalid');
  const sealed = encryptCookie(JSON.stringify({ t: token, exp: d.clock.now() + HANDOFF_TTL_MS }), PURPOSE);
  return { handoff: sealed, expires_in: HANDOFF_TTL_MS / 1000 };
}

/** Once and within its time; a second redemption (the real app after a catching one) reads as expired. */
export async function redeemHandoff(d: HandoffDependencies, handoff: string, ip: string) {
  await underLimit(d, `share-redeem|${throttleAddress(ip)}`);
  // Base64 decoding drops stray trailing characters: a second spelling of the same handle would
  // count as unused below, so only the canonical one is accepted.
  if (Buffer.from(handoff, 'base64url').toString('base64url') !== handoff)
    failDomain('invalid', 'share_handoff_invalid');
  const plain = decryptCookie(handoff, PURPOSE);
  const sealed = plain === null ? null : (JSON.parse(plain) as { t?: unknown; exp?: unknown });
  const token = typeof sealed?.t === 'string' ? sealed.t : '';
  const fresh = typeof sealed?.exp === 'number' && sealed.exp > d.clock.now();
  if (!fresh || !SECRET_FORMAT.test(token)) failDomain('invalid', 'share_handoff_invalid');
  const used = await d.throttle.countInWindow(`share-handoff-used|${secretHash(handoff)}`, HANDOFF_TTL_MS / 60_000);
  if (used.count > 1) failDomain('invalid', 'share_handoff_invalid');
  return { token };
}
