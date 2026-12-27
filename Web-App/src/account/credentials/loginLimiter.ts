/** The address comes as a value; which one a request has is decided by the HTTP layer. */
import { log } from '../../infra/log';
import { singleValue } from '../../infra/validate';
import { reportAndDeliver } from '../../infra/error';
import { searchValue, sameSignature } from '../../infra/secret';
import { failDomain, type ErrorCode } from '../../infra/errorTexts';
import type { AccountContext } from '../context';
import { throttleAddress } from '../../infra/throttleAddress';

export const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

/** Per account across all addresses, doubling: an attacker guesses about 15 times per quarter hour,
 * the owner waits seconds after a typo instead of a fixed lock.
 * @internal only tests read it */
export function waitTimeSeconds(failedAttempts: number): number {
  if (failedAttempts < MAX_ATTEMPTS) return 0;
  return Math.min(2 ** (failedAttempts - MAX_ATTEMPTS), WINDOW_MS / 1000);
}
/** Across ALL names: the limit per account would otherwise allow password spraying.
 * @internal only tests read it */
export const MAX_PER_ADDRESS = 30;
const KNOWN_MIN = 30 * 24 * 60;
const WINDOW_MIN = WINDOW_MS / 60000;
/** A reserved slot whose check was never reported expires after this. */
const RUNNING_EXPIRY_S = 60;

// singleValue(): if the name arrives twice, Express returns an array.
const _entered = (name: string) => singleValue(name).toLowerCase();
/** Per address and the name AS ENTERED, not per account: this lock answers with its own 429, which must
 * not tell that a username and an address belong to one account. Only HMACs: a name is sometimes a
 * password, and the reading role reads the table. */
const _key = (ip: string, name: string) => `login|${addressDigest(ip)}|${namedDigest(_entered(name))}`;
const _addressKey = (ip: string) => `login-adresse|${addressDigest(ip)}`;
const _nameKey = (name: string) => `login-name|${singleValue(name).toLowerCase()}`;
/** The approval link counts for an address; the reading role reads the table, so only its HMAC. */
function addressDigest(ip: string): string {
  // German on purpose: HKDF purpose of stored values; a new one forgets them
  return searchValue('anmeldeadresse', throttleAddress(ip));
}
/** "Known" means this browser signed in to the account before (its device cookie, deviceCookie.ts), not
 * this address: behind a shared NAT a stranger would otherwise inherit the owner's exemption from the
 * account's throttle. The row lives 30 days and holds only an HMAC of the device secret. */
function deviceDigest(device: string): string {
  return searchValue('login-device', device);
}
const _knownKey = (device: string, key: string) => `login-known-device|${deviceDigest(device)}|${key}`;
const _successKey = (device: string, key: string) => `login-device-success|${deviceDigest(device)}|${key}`;
async function knownDevice(k: AccountContext, device: string | null | undefined, key: string): Promise<boolean> {
  return !!device && !!(await k.throttle.counterState(_knownKey(device, key), KNOWN_MIN));
}

/** Name and email of an account count together, otherwise every limit would apply twice.
 * Lower-cased by PostgreSQL as on login: JS turns "İ" into two characters. */
async function accountKey(k: AccountContext, username: string): Promise<string> {
  // Exception: with a disrupted database the throttle keeps counting in memory
  // (inMemory); without an account then by the name, instead of locking the login.
  const row = await k.accounts
    .accountByLoginName(singleValue(username))
    .catch(reportAndDeliver('login:account-id', null));
  if (row?.id) return `konto:${row.id}`;
  return `name:${namedDigest(row?.identifier ?? singleValue(username).toLowerCase())}`;
}

/** An unknown name is often a mistyped password, and the reading role reads the
 * table: only the HMAC, which stays the same for the same name and keeps counting. */
function namedDigest(name: string): string {
  // German on purpose: HKDF purpose of stored values; a new one forgets them
  return searchValue('anmeldename', name);
}

export type Lock = { code: ErrorCode; vars: { minutes: number } };

/** Occupies the attempt; loginFailed, loginSucceeded, countThrottledAttempt or releaseLoginSlots release it.
 * @returns a lock the requester caused (address, or address and entered name), `'throttled'` when the
 *   account's own throttle holds, or null */
export async function loginAllowed(
  k: AccountContext,
  ip: string,
  username: string,
  device?: string | null,
): Promise<Lock | 'throttled' | null> {
  const key = await accountKey(k, username);
  // Known device: only the lock per address and entered name. Total lock and waiting time could otherwise
  // be turned against the owner; behind a proxy everyone shares one address.
  const known = await knownDevice(k, device, key);
  const total = await k.throttle.reserve(
    _addressKey(ip),
    WINDOW_MIN,
    RUNNING_EXPIRY_S,
    s => known || s.count + s.running < MAX_PER_ADDRESS,
  );
  if (!total.ok) return { code: 'too_many_failed_attempts', vars: { minutes: total.state.waitMin } };
  const address = await k.throttle.reserve(
    _key(ip, username),
    WINDOW_MIN,
    RUNNING_EXPIRY_S,
    s => s.count + s.running < MAX_ATTEMPTS,
  );
  if (!address.ok) {
    await k.throttle.releaseSlot(_addressKey(ip));
    return { code: 'too_many_failed_attempts', vars: { minutes: address.state.waitMin } };
  }
  if (known) return null;
  const account = await k.throttle.reserve(_nameKey(key), WINDOW_MIN, RUNNING_EXPIRY_S, s => {
    const rest = waitTimeSeconds(s.count) - s.sinceLast;
    // In the waiting-time phase at most one attempt at a time per account.
    return rest <= 0 && (s.count < MAX_ATTEMPTS || s.running === 0);
  });
  // A 429 here would hold for every name of the account and so link them; the caller answers like a failed login.
  return account.ok ? null : 'throttled';
}

/** An attempt under the account's throttle counts where the requester can see it (address, entered name),
 * like a failed attempt on an unknown name; the account's counters stay as they are. */
export async function countThrottledAttempt(k: AccountContext, ip: string, username: string): Promise<void> {
  await k.throttle.countAttempt(_key(ip, username), WINDOW_MIN);
  await k.throttle.countAttempt(_addressKey(ip), WINDOW_MIN);
}

/** Under the account's throttle only the requester's two slots are occupied. */
export async function releaseThrottledSlots(k: AccountContext, ip: string, username: string): Promise<void> {
  await k.throttle.releaseSlot(_key(ip, username));
  await k.throttle.releaseSlot(_addressKey(ip));
}

export async function releaseLoginSlots(k: AccountContext, ip: string, username: string): Promise<void> {
  const key = await accountKey(k, username);
  await k.throttle.releaseSlot(_key(ip, username));
  await k.throttle.releaseSlot(_nameKey(key));
  await k.throttle.releaseSlot(_addressKey(ip));
}

/** @returns the account's failed attempts in the window and whether the daily limit was just reached */
export async function loginFailed(
  k: AccountContext,
  ip: string,
  username: string,
  device?: string | null,
): Promise<{ n: number; dailyLimit: boolean }> {
  const key = await accountKey(k, username);
  await k.throttle.countAttempt(_key(ip, username), WINDOW_MIN);
  const n = await k.throttle.countAttempt(_nameKey(key), WINDOW_MIN);
  await k.throttle.countAttempt(_addressKey(ip), WINDOW_MIN);
  const dayCount = await k.throttle.countAttempt(await _dayKey(k, ip, key, device), ACCOUNT_WINDOW_MIN);
  return { n, dailyLimit: dayCount === MAX_PER_ACCOUNT_DAY };
}

/** A known device bypasses the account throttle, but at most 480 guesses a day; above that the password
 * needs a second factor (passkey and reset stay open). Known devices and approved addresses count
 * apart, so a stranger cannot lock the owner out of their own devices. */
const MAX_PER_ACCOUNT_DAY = 50;
async function _dayKey(k: AccountContext, ip: string, key: string, device?: string | null): Promise<string> {
  if (device && (await knownDevice(k, device, key))) return `login-tag|${key}|d:${deviceDigest(device)}`;
  const approved = !!(await k.throttle.counterState(_approvalKey(key, addressDigest(ip)), ACCOUNT_WINDOW_MIN));
  return approved ? `login-tag|${key}|${addressDigest(ip)}` : `login-tag|${key}`;
}

/** Above the daily limit a stranger would lock the owner out at every new place: a signed, single-use
 * link lets the address of the locked login count like a known one for a day. */
const _approvalKey = (key: string, fingerprint: string) => `login-freigabe|${key}|${fingerprint}`;
const approvalSignature = (uid: number, fingerprint: string, until: number) =>
  // German on purpose: HKDF purpose of links already sent
  searchValue('anmeldefreigabe', `${uid}|${fingerprint}|${until}`);
export function loginApprovalToken(k: AccountContext, ip: string, uid: number): string {
  const fingerprint = addressDigest(ip);
  const until = Math.floor(k.clock.now() / 1000) + ACCOUNT_WINDOW_MIN * 60;
  return `${uid}.${fingerprint}.${until}.${approvalSignature(uid, fingerprint, until)}`;
}
export async function approveLogin(k: AccountContext, token: string): Promise<void> {
  const [u, fingerprint = '', b, sig = ''] = String(token).split('.');
  const uid = Number(u),
    until = Number(b);
  const expected = Number.isInteger(uid) && Number.isInteger(until) ? approvalSignature(uid, fingerprint, until) : '';
  const real = sameSignature(expected, sig);
  if (!real || until * 1000 <= k.clock.now()) failDomain('conflict', 'approval_link_invalid');
  if ((await k.throttle.countAttempt(`login-freigabe-benutzt|${sig}`, ACCOUNT_WINDOW_MIN)) > 1)
    failDomain('conflict', 'approval_link_invalid');
  await k.throttle.countAttempt(_approvalKey(`konto:${uid}`, fingerprint), ACCOUNT_WINDOW_MIN);
}
export async function dailyLimitReached(
  k: AccountContext,
  ip: string,
  username: string,
  device?: string | null,
): Promise<boolean> {
  const key = await _dayKey(k, ip, await accountKey(k, username), device);
  return ((await k.throttle.counterState(key, ACCOUNT_WINDOW_MIN))?.count ?? 0) >= MAX_PER_ACCOUNT_DAY;
}
export async function deleteDailyLimit(k: AccountContext, uid: number): Promise<void> {
  await k.throttle.forgetCounter(`login-tag|konto:${uid}`, { alsoBelow: true });
}

export type LoginEvent =
  | 'login_failed'
  | 'login_locked'
  | 'login_daily_limit'
  | 'second_factor_wrong'
  | 'confirmation_failed'
  | 'confirmation_locked'
  | 'confirmation_throttled';
/** One warning line per event for log, app_logs and fail2ban; never password, code
 * or entered name, because a password sometimes lands in the name field. */
export function reportLoginEvent(
  event: LoginEvent,
  details: { ip?: string; account?: number | null; kind?: ConfirmationThrottle; method?: string },
): void {
  const { ip, account, kind, method } = details;
  // Monitoring (fail2ban, app_logs) filters on these keys and values: a rename is a change for its filters.
  log.warn(`[login] ${event}`, {
    event,
    ...(ip ? { address: throttleAddress(ip) } : {}),
    account: account ?? 'unknown',
    ...(kind ? { kind } : {}),
    ...(method ? { method } : {}),
  });
}

/** Only the success shows whether someone got in after failed attempts, and from where; never the name. */
export type LoginMethod = 'password' | 'password+code' | 'password+passkey' | 'passkey' | 'qr';
export function reportLogin(details: { ip?: string | undefined; account: number; method: LoginMethod }): void {
  const { ip, account, method } = details;
  log.info('[login] login_succeeded', {
    event: 'login_succeeded',
    ...(ip ? { address: throttleAddress(ip) } : {}),
    account,
    method,
  });
}

export async function loginSucceeded(
  k: AccountContext,
  ip: string,
  username: string,
  device?: string | null,
): Promise<void> {
  const key = await accountKey(k, username);
  await k.throttle.forgetCounter(_key(ip, username));
  await k.throttle.forgetCounter(_nameKey(key));
  // Only release: a success does not reset the address counter after failed attempts against other accounts.
  await k.throttle.releaseSlot(_addressKey(ip));
  // An app sends no device cookie: it stays unknown and meets the account's throttle like any stranger.
  if (!device) return;
  await k.throttle.countAttempt(_knownKey(device, key), KNOWN_MIN);
  await k.throttle.countAttempt(_successKey(device, key), WINDOW_MIN);
}

/** Soft limit: whoever logs in more often only loses the priority. A hard one would hit
 * the owner, and against the load the locks and the limit already work.
 * @internal only tests read it */
export const SUCCESSES_WITH_PRIORITY = 30;

/** This device last logged in with this name, and not too often. */
export async function knownLogin(
  k: AccountContext,
  device: string | null | undefined,
  username: string,
): Promise<boolean> {
  const key = await accountKey(k, username);
  if (!device || !(await knownDevice(k, device, key))) return false;
  return ((await k.throttle.counterState(_successKey(device, key), WINDOW_MIN))?.count ?? 0) < SUCCESSES_WITH_PRIORITY;
}

/** Every unknown name creates a row; without cleanup the table would grow with every guess. */
export async function cleanUpLoginCounters(k: AccountContext): Promise<number> {
  return k.throttle.cleanUp(KNOWN_MIN);
}

export function countRequest(
  k: AccountContext,
  bucket: string,
  ip: string,
  windowMs: number,
): Promise<{ count: number; waitMin: number; waitSec: number }> {
  return k.throttle.countInWindow(`${bucket}|${throttleAddress(ip)}`, windowMs / 60000);
}

/** Per account and access: a captured access does not lock the owner's emergency throttles.
 * Codes count separately and longer; only a correct code resets them. */
export type ConfirmationThrottle = 'password' | 'factor';
const FACTOR_WINDOW_MIN = 60;
const _confirmationKey = (kind: ConfirmationThrottle, uid: number, method: string) =>
  `${kind === 'factor' ? 'faktor' : 'passwort'}-bestaetigen|${uid}|${method}`;
const window = (kind: ConfirmationThrottle) => (kind === 'factor' ? FACTOR_WINDOW_MIN : WINDOW_MIN);

/** Across all accesses of an account, so several captured accesses do not guess several times;
 * only accesses that guessed wrong themselves get locked. */
const MAX_CONFIRMATION_PER_ACCOUNT = 20;
const ACCOUNT_WINDOW_MIN = 24 * 60;
const _accountConfirmationKey = (kind: ConfirmationThrottle, uid: number) =>
  `${kind === 'factor' ? 'faktor' : 'passwort'}-bestaetigen-konto|${uid}`;

export async function confirmationLocked(
  k: AccountContext,
  kind: ConfirmationThrottle,
  uid: number,
  method: string,
): Promise<Lock | null> {
  const account = await k.throttle.counterState(_accountConfirmationKey(kind, uid), ACCOUNT_WINDOW_MIN);
  const accountFull = !!account && account.count >= MAX_CONFIRMATION_PER_ACCOUNT;
  const r = await k.throttle.reserve(
    _confirmationKey(kind, uid, method),
    window(kind),
    RUNNING_EXPIRY_S,
    s => s.count + s.running < MAX_ATTEMPTS && !(accountFull && s.count > 0),
  );
  if (r.ok) return null;
  const minutes = accountFull && r.state.count < MAX_ATTEMPTS ? account!.waitMin : r.state.waitMin;
  return { code: 'too_many_failed_attempts', vars: { minutes } };
}
/** @returns true if this failed attempt just reached a throttle (access or account) */
export async function confirmationFailed(
  k: AccountContext,
  kind: ConfirmationThrottle,
  uid: number,
  method: string,
): Promise<boolean> {
  const perAccess = await k.throttle.countAttempt(_confirmationKey(kind, uid, method), window(kind));
  const perAccount = await k.throttle.countAttempt(_accountConfirmationKey(kind, uid), ACCOUNT_WINDOW_MIN);
  return perAccess === MAX_ATTEMPTS || perAccount === MAX_CONFIRMATION_PER_ACCOUNT;
}
export async function confirmationSucceeded(
  k: AccountContext,
  kind: ConfirmationThrottle,
  uid: number,
  method: string,
): Promise<void> {
  await k.throttle.forgetCounter(_confirmationKey(kind, uid, method));
}

/** Whoever knows the password would otherwise slowly guess the code under every waiting time;
 * above the limit (24 h per account) only recovery code and passkey apply.
 * @internal only tests read it */
export const MAX_FACTOR_LOGIN_PER_ACCOUNT = 20;
// German on purpose: stored counter; a new key would reset a running lock
const _factorLoginKey = (uid: number) => `faktor-anmeldung-konto|${uid}`;
export async function factorCodeLocked(k: AccountContext, uid: number): Promise<boolean> {
  return (
    ((await k.throttle.counterState(_factorLoginKey(uid), ACCOUNT_WINDOW_MIN))?.count ?? 0) >=
    MAX_FACTOR_LOGIN_PER_ACCOUNT
  );
}
/** @returns true if this failed attempt just reached the limit */
export async function factorCodeWrong(k: AccountContext, uid: number): Promise<boolean> {
  return (await k.throttle.countAttempt(_factorLoginKey(uid), ACCOUNT_WINDOW_MIN)) === MAX_FACTOR_LOGIN_PER_ACCOUNT;
}
