/** What a share is without a database: views, deadlines, secrets and their hashes. */
import crypto from 'node:crypto';

/** Vouchers are not a view on purpose: no share ever opens them. */
const SHARE_VIEWS = ['sets', 'parts', 'minifigs', 'wanted', 'finances'] as const;
export type ShareView = (typeof SHARE_VIEWS)[number];

export const DEFAULT_VALID_DAYS = 90;
export const MAX_VALID_DAYS = 365;
/** Long enough to switch to the mailbox and back, short enough that a code read later is worthless. */
export const CODE_TTL_MS = 15 * 60 * 1000;
/** Eight digits and five tries: one guess in twenty million per code. */
export const CODE_ATTEMPTS = 5;
/** A guest session unused this long ends; prove_share() in migration 0156 holds the same. */
export const SESSION_IDLE_MS = 30 * 86_400_000;
/** An app session without a device key (older apps) can be copied off the device and used elsewhere: it ends
 * sooner, until REQUEST_PROOF_REQUIRED_FROM ends such sessions altogether. */
export const UNBOUND_IDLE_MS = 7 * 86_400_000;
/** A proof's nonce is remembered this long: longer than the ±120 s a proof's time may differ. */
export const PROOF_NONCE_MIN = 5;
/** Use is written at most this often per session, not on every list call. */
export const TOUCH_EVERY_MS = 60 * 60 * 1000;
export const ACTIVE_SHARES_MAX = 50;
/** An ended share stays visible to the owner this long, then goes with its addresses and log (PRIVACY.md). */
export const ENDED_KEEP_DAYS = 90;
/** The owner sees the latest entries; older ones carry nothing worth keeping. */
export const ACCESS_LOG_KEEP = 50;

export type ShareStatus = 'active' | 'expired' | 'revoked';

export function shareStatus(s: { revoked_at: Date | null; expires_at: Date }, now: number): ShareStatus {
  if (s.revoked_at) return 'revoked';
  return new Date(s.expires_at).getTime() <= now ? 'expired' : 'active';
}

/** 256 random bits, base64url: the share token and the guest session. */
export function newSecret(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export const SECRET_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export function secretHash(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function newCode(): string {
  return String(crypto.randomInt(0, 100_000_000)).padStart(8, '0');
}

/** Spaces and dashes typed off a mail do not count. */
export function codeHash(shareId: number, code: string): string {
  const digits = code.replace(/[\s-]/g, '');
  return crypto.createHash('sha256').update(`${shareId}:${digits}`, 'utf8').digest('hex');
}

/** Constant time over equal-length hex digests. */
export function sameDigest(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

export function onlyViews(v: readonly string[]): ShareView[] {
  return SHARE_VIEWS.filter(n => v.includes(n));
}

/** Purchase prices belong to the finances: released apps send the switch as on for a share without them, and its
 * owner never saw it. Applies where a share is created and where one is read. */
export function pricesShown(views: readonly string[], wanted: boolean): boolean {
  return wanted && views.includes('finances');
}
