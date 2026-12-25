// The value forms of the settings: each refuses a wrong value with a sentence the operator can act on.
import { z } from 'zod';
import { type Environment, readVariable } from './configEnvironment';

export const percent = z
  .string()
  .transform(Number)
  .refine(n => Number.isFinite(n) && n >= 0 && n <= 100, 'is not a percentage from 0 to 100');

/** 'beides' is the value from before the English names; it still means both. */
export const role = z
  .string()
  .transform(v => v.toLowerCase())
  // compat: role-beides
  .transform(v => (v === 'beides' ? 'both' : v))
  .pipe(z.enum(['web', 'jobs', 'both'], 'is neither web nor jobs nor both'));

export const secondFactorScope = z
  .string()
  .transform(v => v.toLowerCase())
  .pipe(z.enum(['admins', 'all'], 'is neither admins nor all'));

const fingerprint = (f: string) => f.replace(/:/g, '').toUpperCase();

/** Every signing key (own, Play App Signing, debug) yields a different hash; which version a
 * server's users have is only known by its operator. Empty: no passkey response from an app. */
export const androidCertificates = z
  .string()
  .transform(raw => raw.split(/[\s,;]+/).filter(Boolean))
  .superRefine((list, c) => {
    const wrong = list.filter(f => !/^[0-9A-F]{64}$/.test(fingerprint(f)));
    if (wrong.length)
      c.addIssue({ code: 'custom', message: `${wrong.join(', ')} is not a SHA-256 fingerprint (64 hex characters)` });
  })
  .transform(list => [...new Set(list.map(fingerprint))]);

/** At most four keys: the next one and a reserve; the app ignores a longer header as a whole. */
export const spkiList = z
  .string()
  .transform(raw => [...new Set(raw.split(/[\s,;]+/).filter(Boolean))])
  .superRefine((list, c) => {
    const wrong = list.filter(v => !/^[A-Za-z0-9+/]{43}=$/.test(v) || Buffer.from(v, 'base64').length !== 32);
    if (wrong.length)
      c.addIssue({ code: 'custom', message: `${wrong.join(', ')} is not an SPKI SHA-256 in Base64 (44 characters)` });
    if (list.length > 4) c.addIssue({ code: 'custom', message: 'at most 4 keys' });
  });

export const packageName = z.string().regex(/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/, 'is not a package name');

export const patchMonth = z
  .string()
  .regex(/^20\d\d(0[1-9]|1[0-2])$/, 'is not a month YYYYMM')
  .transform(Number);

export const httpAddress = z
  .string()
  .transform(v => v.replace(/\/+$/, ''))
  .refine(v => /^https?:\/\/[^/\s]+/i.test(v), 'is not an http(s) address');

/** A data key is 32 bytes as base64; anything else is reported, not shortened. */
export const dataKey = (hint: string) =>
  z.string().refine(v => Buffer.from(v, 'base64').length === 32, `must be 32 bytes as base64 (${hint})`);

const LEGACY_KEY_CUTOFF_DATE = '2027-02-01';

export const LEGACY_CUTOFF = new Date(`${LEGACY_KEY_CUTOFF_DATE}T00:00:00Z`);

/** Only earlier, never later: a date in the distant future would let unattested keys apply permanently. */
export const legacyKeyUntil = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'is not a date YYYY-MM-DD')
  .transform(v => new Date(`${v}T00:00:00Z`))
  .refine(d => !Number.isNaN(d.getTime()), 'is not a date YYYY-MM-DD')
  .refine(
    d => d.getTime() <= LEGACY_CUTOFF.getTime(),
    `is after ${LEGACY_KEY_CUTOFF_DATE}; only an earlier date is allowed`,
  );

/** Any day, past or future: the operator picks when released apps without request signing have to re-pair. */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'is not a date YYYY-MM-DD')
  .transform(v => new Date(`${v}T00:00:00Z`))
  .refine(d => !Number.isNaN(d.getTime()), 'is not a date YYYY-MM-DD');

/** A day, or `off` for a deliberate "never" that startBans() refuses unless confirmed. */
export const dayOrOff = z.union([z.literal('off').transform(() => null), isoDay]);

/** Safe enough to be inserted into a connection option. */
function timeZoneValid(name: string): boolean {
  if (!/^[A-Za-z0-9_+\-/]+$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('de', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** If set explicitly, the zone must be correct; TZ and the process zone are only
 * a fallback and fall back to UTC for a foreign value. */
export function zoneFrom(env: Environment, error: string[]): string {
  const known = z.string().refine(timeZoneValid, 'is not a known time zone');
  const explicit = readVariable(env, 'ACQUISITION_TIME_ZONE', known, '', error);
  const zone = explicit || env.TZ?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return timeZoneValid(zone) ? zone : 'UTC';
}

/** Every account by default; the test runs sign in hundreds of accounts without a factor, and the requirement
 * itself is tested with an explicit value (test/account/admin-second-factor-db.test.js). */
export const factorDefault = (nodeEnv: string): 'admins' | 'all' => (nodeEnv === 'test' ? 'admins' : 'all');

/** The preload list rejects a header without both; a partial header would look submitted but not be. */
export function checkHstsPreload(
  k: { hstsPreload: boolean; hstsIncludeSubdomains: boolean; hstsMaxAge: number },
  f: string[],
): void {
  if (k.hstsPreload && (!k.hstsIncludeSubdomains || k.hstsMaxAge < 31_536_000))
    f.push('HSTS_PRELOAD=1 needs HSTS_INCLUDE_SUBDOMAINS=1 and HSTS_MAX_AGE of at least 31536000');
}
