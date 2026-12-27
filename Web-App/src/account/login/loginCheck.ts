/** Checking credentials: password, account state, second factor, throttle. */
import {
  PASSWORD_MIN_CHARS,
  passwordTooShort,
  HashOverload,
  needsNewHash,
  hashPassword,
  passwordFitsEvenly,
  DUMMY_HASH,
  loginAllowed,
  knownLogin,
  releaseLoginSlots,
  loginFailed,
  loginSucceeded,
  reportLoginEvent,
  reportLogin,
  factorCodeLocked,
  factorCodeWrong,
  dailyLimitReached,
  countThrottledAttempt,
  releaseThrottledSlots,
  loginApprovalToken,
  countRequest,
  MAX_ATTEMPTS,
  type LoginEvent,
  type LoginMethod,
  accountThrottled,
  passkeyOnlyActive,
} from '../credentials';
import { duplicateAs, failDomain, type ErrorKind, type ErrorCode } from '../../infra/errorTexts';
import { notifyInBackground } from '../accountNotice';
import { logAndContinue } from '../../infra/error';
import { tokenDigest } from '../deviceAuth';
import { accessTransaction } from '../accesses';
import { loginNameValid } from '../nameRules';
import type { AccountContext } from '../context';
import { relyingParty } from '../../factors';

const DAY_MS = 86_400_000;

export interface AccountState {
  is_active: boolean;
  email_verified: boolean;
  email?: string | null;
  is_admin: boolean;
  registration_pending?: boolean;
  [k: string]: unknown;
}

/** Empty counts like "not there": the hash of an empty string is a valid SHA-256 value. */
export async function verifyEmailToken(
  k: AccountContext,
  token: string | null | undefined,
): Promise<{ userId: number }> {
  const empty = token === undefined || token === null || String(token).trim() === '';
  const hash = tokenDigest(String(token));
  const id = empty ? undefined : await k.accounts.accountByEmailToken(hash);
  if (id === undefined) failDomain('invalid', 'confirmation_link_invalid');
  const ok = await accessTransaction(k, t => t.accounts.adoptEmailNew(id, hash)).catch(duplicateAs(false));
  if (!ok) {
    await k.accounts.discardEmailNew(id, hash);
    failDomain('invalid', 'email_taken');
  }
  return { userId: id };
}

/** A constant, so all routes that set a password check the same length. */
export { PASSWORD_MIN_CHARS, passwordTooShort };

/** After a successful password check. The rejection comes as a CODE, because the
 * route knows which language the requester sees.
 * @returns null = login allowed */
export function assertLoginAllowed(
  user: AccountState,
): { kind: ErrorKind; code: ErrorCode; unverified?: boolean } | null {
  if (!user.is_active) return { kind: 'forbidden', code: 'account_deactivated' };
  if (user.registration_pending === true && !user.is_admin)
    return { kind: 'forbidden', code: 'email_not_confirmed', unverified: true };
  return null;
}

/** The highest cost of old bcrypt hashes, asked once per interval: an argon2-only install then pays no
 * extra compare, and the query is not on every login. An upgrade asks again at once. */
const LEGACY_CHECK_MS = 600_000;
let legacy: { cost: Promise<number | null>; at: number } | null = null;

function legacyHashCost(k: AccountContext): Promise<number | null> {
  if (!legacy || k.clock.now() - legacy.at > LEGACY_CHECK_MS) {
    const cost = k.accesses.legacyHashCost();
    legacy = { cost, at: k.clock.now() };
    cost.catch(() => {
      legacy = null;
    });
  }
  return legacy.cost;
}

/** After a hash was replaced, or when the users table was changed outside the login. */
export function legacyHashesChanged(): void {
  legacy = null;
}

/** Domain, not HTTP: the HTTP layer chooses the status (src/http/errorKind.ts). */
interface LoginRejection {
  kind: ErrorKind;
  code: ErrorCode;
  vars?: Record<string, string | number>;
  /** The client then shows "Resend email". */
  unverified?: boolean;
  /** The code field belongs on screen: a code is missing, or one was sent and the login failed. */
  secondFactor?: boolean;
  /** Instead of the code a passkey response works too. */
  passkey?: boolean;
}

export type LoginResult =
  { ok: true; user: Record<string, unknown>; method: LoginMethod } | { ok: false; refusal: LoginRejection };

export interface Origin {
  ip?: string | null;
  /** The browser's device secret if it sent one (deviceCookie.ts); an app sends none. */
  device?: string | null;
}

/** Where an attempt comes from: the address for the throttles on it, the device for "known". */
type At = { ip: string; device: string | null };

function refusal(
  kind: ErrorKind,
  code: ErrorCode,
  vars?: Record<string, string | number>,
  unverified?: boolean,
  secondFactor?: boolean,
): LoginResult {
  return {
    ok: false,
    refusal: {
      kind,
      code,
      ...(vars ? { vars } : {}),
      ...(unverified ? { unverified: true } : {}),
      ...(secondFactor ? { secondFactor: true } : {}),
    },
  };
}

function factorSent(code: string | number | null | undefined, passkeyResponse: unknown): boolean {
  return (passkeyResponse !== undefined && passkeyResponse !== null) || !!String(code ?? '').trim();
}

/** Only after password and second factor: the plaintext only exists on a login. */
async function upgradeHash(k: AccountContext, user: { id: number; password_hash: string }, password: string) {
  if (!needsNewHash(user.password_hash)) return;
  await k.accesses.replacePasswordHash(user.id, user.password_hash, await hashPassword(password));
  legacyHashesChanged();
}

/** The only place where credentials are checked: two versions for
 * webapp and app had diverged once already.
 * @param username username OR email address. */
export async function checkCredentials(
  k: AccountContext,
  origin: Origin,
  username: string | null | undefined,
  password: string | null | undefined,
  code?: string | number | null | undefined,
  passkeyResponse?: unknown,
): Promise<LoginResult> {
  if (!username || !password) return refusal('invalid', 'username_password');
  if (!loginNameValid(username)) return refusal('invalid', 'enter_name_or_email');
  return checkValidCredentials(k, origin, String(username), password, code, passkeyResponse);
}

async function checkValidCredentials(
  k: AccountContext,
  origin: Origin,
  name: string,
  password: string,
  code: string | number | null | undefined,
  passkeyResponse: unknown,
): Promise<LoginResult> {
  const at: At = { ip: origin.ip || '?', device: origin.device ?? null };
  const { ip } = at;
  const withFactor = factorSent(code, passkeyResponse);
  const locked = await loginAllowed(k, ip, name, at.device);
  if (locked) return lockedRefusal(k, { ip, name, password, withFactor }, locked);

  const user = await k.accesses.accountForLogin(name);
  const { passkeyOnly, factorOn } = await factorState(k, user?.id ?? 0);
  const limited = await overDailyLimit(k, at, name, user?.id, factorOn && withFactor);
  if (!withFactor && (!user || factorOn || limited)) return askForCode(k, at, name, user, password);
  if (limited) return asWrongCode(k, at, name, user?.id, password);
  const passwordRefusal = await checkPassword(k, at, name, user, password, withFactor);
  if (passwordRefusal || !user) return passwordRefusal ?? refusal('not_signed_in', 'credentials_invalid');
  const factor = await checkSecondFactor(k, { at, name, uid: user.id, passkeyOnly }, { code, passkeyResponse });
  if ('refused' in factor) return factor.refused;
  const method = factor.method;
  await upgradeHash(k, user, password);
  await loginSucceeded(k, ip, name, at.device);
  reportLogin({ ip, account: Number(user.id), method });
  return { ok: true, user, method };
}

type LoginUser = Awaited<ReturnType<AccountContext['accesses']['accountForLogin']>>;

/** Runs for unknown names too (id 0 has none): the same queries, the same time. „Nur Passkey“ answers
 * like an active factor, so it reveals neither itself nor the password. */
async function factorState(k: AccountContext, uid: number): Promise<{ passkeyOnly: boolean; factorOn: boolean }> {
  const passkeyOnly = await passkeyOnlyActive(k, uid);
  return { passkeyOnly, factorOn: (await k.factors.isActive(uid)) || passkeyOnly };
}

/** Even without a hit, against DUMMY_HASH: the same time for unknown names (passwordFitsEvenly). Whoever last logged in
 * from here waits at the front under load: a flood of foreign addresses does not lock them out.
 * @returns the refusal, or null when the password fits an account that may log in */
async function checkPassword(
  k: AccountContext,
  at: At,
  name: string,
  user: LoginUser,
  password: string,
  withFactor: boolean,
): Promise<LoginResult | null> {
  const passwordMatches = await hashCompared(k, at, name, user, password);
  if (typeof passwordMatches !== 'boolean') return passwordMatches;
  // Locked or unconfirmed like a wrong password: a rejection of its own would reveal that it was right.
  // Without a code the answer is askForCode()'s: an answer of its own would tell that a name
  // belongs to an account without a second factor.
  if (!user || !passwordMatches || assertLoginAllowed(user)) {
    await failedAttempt(k, 'login_failed', at, name, user?.id);
    return codeRefusal(k, withFactor ? 'credentials_or_code_invalid' : 'second_factor_required');
  }
  return null;
}

async function hashCompared(
  k: AccountContext,
  at: At,
  name: string,
  user: LoginUser,
  password: string,
): Promise<boolean | LoginResult> {
  const priority = await knownLogin(k, at.device, name);
  try {
    return await passwordFitsEvenly(password, user?.password_hash || DUMMY_HASH, await legacyHashCost(k), priority);
  } catch (e) {
    if (!(e instanceof HashOverload)) throw e;
    await releaseLoginSlots(k, at.ip, name);
    return refusal('unavailable', 'server_busy');
  }
}

/** No code yet, and a second factor (or no account): the same answer whether the password was right,
 * so it confirms no password that still lacks its factor, and unknown names look like such accounts.
 * The hash runs and the attempt counts either way: neither the time nor the lock may tell them apart. */
async function askForCode(
  k: AccountContext,
  at: At,
  name: string,
  user: LoginUser,
  password: string,
): Promise<LoginResult> {
  const passwordMatches = await hashCompared(k, at, name, user, password);
  if (typeof passwordMatches !== 'boolean') return passwordMatches;
  const fits = !!user && passwordMatches && !assertLoginAllowed(user);
  await failedAttempt(k, fits ? null : 'login_failed', at, name, user?.id);
  return codeRefusal(k, 'second_factor_required');
}

/** Keeps the code field on screen; the passkey offer depends on the server, not on the account. */
function codeRefusal(k: AccountContext, code: ErrorCode): LoginResult {
  const r = refusal('not_signed_in', code, undefined, false, true);
  if (!r.ok && relyingParty(k.config.appBaseUrl) !== null) r.refusal.passkey = true;
  return r;
}

/** The second factor, once the password was right and a code or passkey came along. A passkey
 * replaces the code — bound to THIS account. Every failure reads like a wrong password: a reply of
 * its own would confirm the password (the owner learns of a guessed code by mail). */
async function checkSecondFactor(
  k: AccountContext,
  who: { at: At; name: string; uid: number; passkeyOnly: boolean },
  factor: { code: string | number | null | undefined; passkeyResponse?: unknown },
): Promise<{ refused: LoginResult } | { method: LoginMethod }> {
  const { at, name, uid, passkeyOnly } = who;
  const { code, passkeyResponse } = factor;
  if (!passkeyOnly && !(await k.factors.isActive(uid))) return { method: 'password' };
  const withPasskey = passkeyResponse !== undefined && passkeyResponse !== null;
  const onlyFallbackPath = !withPasskey && (await factorCodeLocked(k, uid));
  // „Nur Passkey“: a code is refused like a wrong one, whatever it is.
  const valid = withPasskey
    ? (await k.factors.verifyAuthentication(passkeyResponse, 'second_factor', uid)) === uid
    : !passkeyOnly && (await k.factors.checkCode(uid, code, !onlyFallbackPath));
  if (!valid) {
    await failedAttempt(k, 'second_factor_wrong', at, name, uid);
    // Immediately, not only with the account lock: whoever guesses here knows the password.
    const reached = !withPasskey && !passkeyOnly && (await factorCodeWrong(k, uid));
    if (reached) notifyInBackground(k, uid, 'second_factor_locked');
    return { refused: codeRefusal(k, 'credentials_or_code_invalid') };
  }
  return { method: withPasskey ? 'password+passkey' : 'password+code' };
}

/** Above the daily limit only code or passkey with an active factor open the account. The refusal is the
 * same as a wrong code's, or it would tell accounts from unknown names; decided before the password check. */
async function overDailyLimit(
  k: AccountContext,
  at: At,
  name: string,
  account: number | undefined,
  factorProof: boolean,
): Promise<boolean> {
  const { ip } = at;
  if (factorProof || !(await dailyLimitReached(k, ip, name, at.device))) return false;
  reportLoginEvent('login_daily_limit', { ip, account: account ?? null });
  // Not awaited: its queries run only for an existing account and would show in the answer's time.
  if (account !== undefined) void offerLoginApproval(k, ip, account).catch(logAndContinue('login:offer-release'));
  return true;
}

/** A wrong code's answer without the password's result: the hash still runs for the time, the attempt counts. */
async function asWrongCode(
  k: AccountContext,
  at: At,
  name: string,
  account: number | undefined,
  password: string,
): Promise<LoginResult> {
  const r = await hashCompared(k, at, name, undefined, password);
  if (typeof r !== 'boolean') return r;
  await failedAttempt(k, 'login_failed', at, name, account);
  return codeRefusal(k, 'credentials_or_code_invalid');
}

/** A lock the requester caused answers 429. The account's own throttle answers like a failed login
 * (askForCode's rules): a 429 would hold for every name of the account and so link them. The hash runs
 * for the time; only the requester's own counters count. */
async function lockedRefusal(
  k: AccountContext,
  a: { ip: string; name: string; password: string; withFactor: boolean },
  locked: NonNullable<Awaited<ReturnType<typeof loginAllowed>>>,
): Promise<LoginResult> {
  const { ip, name } = a;
  reportLoginEvent('login_locked', { ip, account: (await k.accesses.accountForLogin(name))?.id ?? null });
  if (locked !== 'throttled') return refusal('too_many', locked.code, locked.vars);
  try {
    await passwordFitsEvenly(a.password, DUMMY_HASH, await legacyHashCost(k), false);
  } catch (e) {
    if (!(e instanceof HashOverload)) throw e;
    await releaseThrottledSlots(k, ip, name);
    return refusal('unavailable', 'server_busy');
  }
  await countThrottledAttempt(k, ip, name);
  return codeRefusal(k, a.withFactor ? 'credentials_or_code_invalid' : 'second_factor_required');
}

/** Without a second factor the owner would only have "forgot password" at a new place: one link per
 * address and hour, at most ten a day, so a stranger does not flood the mailbox. */
async function offerLoginApproval(k: AccountContext, ip: string, account: number): Promise<void> {
  if (await k.factors.isActive(account)) return;
  if ((await countRequest(k, `freigabe-mail|konto:${account}`, ip, 3_600_000)).count > 1) return;
  if (await accountThrottled(k, 'freigabe-mail', account, 10, DAY_MS)) return;
  notifyInBackground(k, account, 'login_release', undefined, {
    loginApprovalToken: loginApprovalToken(k, ip, account),
    address: ip,
  });
}

/** When the account lock is reached, the owner learns about it, at most once a day:
 * only they know whether they mistyped. */
async function failedAttempt(
  k: AccountContext,
  event: LoginEvent | null,
  at: At,
  name: string,
  account?: number,
): Promise<void> {
  if (event) reportLoginEvent(event, { ip: at.ip, account: account ?? null });
  const { n, dailyLimit } = await loginFailed(k, at.ip, name, at.device);
  if (account === undefined) return;
  if (dailyLimit) notifyInBackground(k, account, 'login_daily_limit');
  // Not awaited, as offerLoginApproval: only an existing account reaches this query.
  else if (n === MAX_ATTEMPTS) void throttledHint(k, account).catch(logAndContinue('login:throttled-hint'));
}

async function throttledHint(k: AccountContext, account: number): Promise<void> {
  if (!(await accountThrottled(k, 'sperr-hinweis', account, 1, DAY_MS)))
    notifyInBackground(k, account, 'login_throttled');
}
