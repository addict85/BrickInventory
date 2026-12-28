/** Login, token and profile under /api/v2/auth; the sub-routers from routes/auth/ hang behind it. */
import { log } from '../src/infra/log';
import {
  accessGuards,
  login,
  establishSession,
  userId,
  signedInUserId,
  ipThrottle,
  reportAccessChange,
  requireStepUp,
  stepUpNotNeeded,
  whoAmI,
  proofRefusal,
  grantOnboardingProof,
} from '../src/account/http';
import { cookieStaysFrom, sessionCookieName, sessionCookieOptions } from '../src/http/sessionCookie';
import type { Request, Response } from 'express';
import { failDomain, notFound, DomainError } from '../src/infra/errorTexts';
import { buildUserRouter } from './auth/users';
import { buildSecondFactorRouter } from './auth/secondFactor';
import { buildRegistrationRouter } from './auth/registration';
import { buildQrRouter } from './auth/qr';
import { buildPasskeyRouter } from './auth/passkey';
import { contractRouter, type Reply, type OpenRequest } from '../src/http/contractRouter';
import {
  assertLoginAllowed,
  OVERLAP_MS,
  deviceNameContentValid,
  reportLogin,
  checkProfileChange,
  tokenDigest,
  type SignedIn,
  type TokenRequest,
} from '../src/account';
import type { Services } from '../src/services';
type Refusal = Extract<Awaited<ReturnType<typeof login>>, { ok: false }>['refusal'];
/** The same path after password and passkey. Token OR session: the session would carry the rights past the
 * token's scope. cookie_missing always, also as false: then the UI does not guess "without HTTPS" on a 401. */
async function signedInResponses(
  d: Pick<Services, 'account' | 'login' | 'accesses' | 'accountAdmin' | 'config' | 'clock'>,
  req: Request,
  res: Response,
  user: SignedIn,
  wish: TokenRequest,
  withToken: boolean,
  requestKey?: { chain: string[] } | undefined,
) {
  await d.accountAdmin.cancelTakeovers(Number(user.id));
  if (!withToken) {
    await establishSession(
      d,
      req,
      {
        userId: Number(user.id),
        username: user.username,
        isAdmin: user.is_admin,
        mustChangePassword: user.must_change_password === true,
      },
      d.config,
    );
    if (user.must_change_password === true) grantOnboardingProof(req, 'password_change', d.clock.now());
    else if (await d.account.openFactorRequired(Number(user.id), user.is_admin === true))
      grantOnboardingProof(req, 'second_factor_setup', d.clock.now());
  }
  const answer = await d.login.loginResponse(user, wish, withToken, req.ip);
  // With the key in the same request the new family is bound before its token ever leaves the server.
  const token = 'token' in answer && typeof answer.token === 'string' ? answer.token : null;
  const bound = token && requestKey ? await d.login.bindAtSignIn(tokenDigest(token), requestKey.chain) : null;
  res.json({
    success: true,
    ...answer,
    cookie_missing: !withToken && cookieStaysFrom(req, d.config),
    ...(bound === null ? {} : boundFields(bound)),
  });
}

/** What the sign-in says about the key sent along; the refusal lets the app advise instead of trying forever. */
function boundFields(b: Awaited<ReturnType<Deps['login']['bindAtSignIn']>>) {
  return {
    request_key_bound: b.bound,
    ...(b.attested === undefined ? {} : { request_key_attested: b.attested }),
    ...(b.refusal ? { request_key_refusal: { ...b.refusal } } : {}),
  };
}

/** `second_factor` shows the code field (or `passkey`), `unverified` shows "Resend email?". */
function loginRejections(refusal: Refusal): never {
  const { kind, code, vars, unverified, secondFactor, passkey } = refusal;
  const extra = secondFactor
    ? { second_factor: true, ...(passkey ? { passkey: true } : {}) }
    : unverified
      ? { unverified: true }
      : undefined;
  throw new DomainError(kind, code, vars, extra);
}

type Deps = Pick<
  Services,
  | 'settings'
  | 'mail'
  | 'account'
  | 'login'
  | 'accesses'
  | 'accountAdmin'
  | 'registration'
  | 'factors'
  | 'profile'
  | 'config'
  | 'clock'
>;

export function buildAuthRouter(d: Deps) {
  const router = contractRouter('/api/v2/auth', accessGuards(d));

  // One guard for session AND token: the app has no session.
  router.endpoint('POST /api/v2/auth/login', (req, res) => postAuthLogin(d, req, res));
  router.endpoint('POST /api/v2/auth/logout', (req, res) => postAuthLogout(d, req, res));
  router.endpoint('GET /api/v2/auth/me', (req, res) => getAuthMe(d, req, res));
  // No state on the server: the nonce carries its own time and signature (src/devices/requestProof.ts).
  router.endpoint('POST /api/v2/auth/bind-nonce', ipThrottle(d, 'bind-nonce', 120, 60 * 60 * 1000), () => ({
    nonce: d.login.bindNonce(),
  }));
  router.endpoint('POST /api/v2/auth/server-proof', ipThrottle(d, 'server-proof', 120, 60 * 60 * 1000), req =>
    d.login.serverProof(req.input.id, req.input.nonce),
  );
  router.endpoint('POST /api/v2/auth/rotate-token', ipThrottle(d, 'token-rotieren', 120, 60 * 60 * 1000), req =>
    postAuthRotateToken(d, req),
  );
  router.endpoint('POST /api/v2/auth/token-create', (req, res) => postAuthTokenCreate(d, req, res));
  router.endpoint('GET /api/v2/auth/profile', req => getAuthProfile(d, req));
  router.endpoint('PUT /api/v2/auth/profile', (req, res) => putAuthProfile(d, req, res));
  router.endpoint('DELETE /api/v2/auth/account', (req, res) => deleteAuthAccount(d, req, res));
  router.endpoint('POST /api/v2/auth/change-password', (req, res) => postAuthChangePassword(d, req, res));
  router.endpoint(
    'POST /api/v2/auth/passkey/login/options',
    ipThrottle(d, 'passkey-optionen', 60, 60 * 60 * 1000),
    req => postAuthPasskeyLoginOptions(d, req),
  );
  router.endpoint('POST /api/v2/auth/passkey/login', ipThrottle(d, 'passkey-login', 30, 60 * 60 * 1000), (req, res) =>
    postAuthPasskeyLogin(d, req, res),
  );

  router.attachOne(buildQrRouter(d));
  router.attachOne(buildPasskeyRouter(d));
  router.attachOne(buildUserRouter(d));
  router.attachOne(buildSecondFactorRouter(d));
  router.attachOne(buildRegistrationRouter(d));
  return router;
}

/** The ONE login for webapp and app, so both meet the same rules. */
async function postAuthLogin(
  d: Deps,
  req: OpenRequest<'POST /api/v2/auth/login'>,
  res: Reply<'POST /api/v2/auth/login'>,
) {
  const { username, password, code: secondCode, without_token, passkey } = req.input;
  if (!deviceNameContentValid(req.input.label)) failDomain('invalid', 'device_name_invalid');
  const check = await login(d, d.config, req, username, password, secondCode, passkey);
  if (!check.ok) loginRejections(check.refusal);
  // A full-scope token carries admin rights: a password alone (phishable) mints only `app`.
  const wish = check.method === 'password' ? { ...req.input, scope: 'app' } : req.input;
  await signedInResponses(d, req, res, check.user as SignedIn, wish, without_token !== true, req.input.request_key);
}

/** End the session AND invalidate the token, so one call clears both. */
async function postAuthLogout(
  d: Deps,
  req: OpenRequest<'POST /api/v2/auth/logout'>,
  res: Reply<'POST /api/v2/auth/logout'>,
) {
  const auth = String(req.headers.authorization || '');
  // An error goes to the client: if the logout were reported as successful, the token would stay valid.
  if (auth.startsWith('Bearer ')) await d.login.deleteToken(auth.slice(7));
  // destroy only exists with session middleware; the app calls without a cookie.
  const { session } = req;
  if (session?.destroy) {
    await new Promise<void>((ok, failed) => session.destroy((e?: unknown) => (e ? failed(e) : ok())));
    // Open streams of this session check immediately, not only at the next tick.
    reportAccessChange();
    res.clearCookie(sessionCookieName(d.config), sessionCookieOptions(d.config));
  }
  return {};
}

/** Session OR token; without login 200 for the browser, 401 for a token. */
function getAuthMe(d: Deps, req: OpenRequest<'GET /api/v2/auth/me'>, res: Reply<'GET /api/v2/auth/me'>) {
  return whoAmI(d, req, res);
}

/** Public: an unlimited token only applies here after the mandatory deadline. */
async function postAuthRotateToken(d: Deps, req: OpenRequest<'POST /api/v2/auth/rotate-token'>) {
  const auth = String(req.headers.authorization || '');
  const previous = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const user = previous ? (await d.login.checkToken(previous, { ip: req.ip, purpose: 'rotation' })).user : null;
  if (!user) failDomain('not_signed_in', 'token_invalid');
  // A bound family swaps only with the device's signature: a copied token cannot extend itself.
  const refusal = await proofRefusal(d, req, previous, user);
  if (refusal) failDomain('not_signed_in', refusal);
  const t = await d.login.rotateToken(previous, req.ip);
  if (!t) failDomain('not_signed_in', 'token_invalid');
  return {
    token: t.token,
    token_info: {
      scope: t.scope,
      expires_at: t.expires_at,
      hard_expires_at: t.hard_expires_at,
      never_expires: t.never_expires,
      rotated_at: t.rotated_at,
      rotation_due: false,
    },
    old_valid_until: t.old_valid_until,
    overlap_seconds: OVERLAP_MS / 1000,
  };
}

/** Only from a session: a token minting tokens would outlive its own scope. A permanent token
 * also outlives a stolen session, so it needs a fresh proof of the owner (step-up). */
async function postAuthTokenCreate(
  d: Deps,
  req: OpenRequest<'POST /api/v2/auth/token-create'>,
  res: Reply<'POST /api/v2/auth/token-create'>,
) {
  if (!req.session?.userId) failDomain('forbidden', 'session_only');
  if (!deviceNameContentValid(req.input.label)) failDomain('invalid', 'device_name_invalid');
  await requireStepUp(d, req, res);
  const userId = signedInUserId(req);
  const t = await d.login.issueDeviceToken(userId, req.input.label, req.input.scope, req.ip);
  return { token: t.token, label: t.label, never_expires: false, token_info: t.token_info };
}

async function getAuthProfile(d: Deps, req: OpenRequest<'GET /api/v2/auth/profile'>) {
  const user = await d.account.profile(userId(req)!);
  if (!user) notFound('user_not_found');
  return { user };
}

async function putAuthProfile(
  d: Deps,
  req: OpenRequest<'PUT /api/v2/auth/profile'>,
  res: Reply<'PUT /api/v2/auth/profile'>,
) {
  const { username, email, first_name, last_name } = req.input;
  const user = await d.account.accountDetail(userId(req)!);
  if (!user) notFound('user_not_found');
  if (checkProfileChange(user, req.input)) await requireStepUp(d, req, res);
  else stepUpNotNeeded(res);
  const r = await d.account.changeProfile(user, { username, email, first_name, last_name });
  if (r.emailChanged) return { emailChanged: true, emailSent: r.emailSent ?? false };
  return {};
}

// The own account, permanently, with a fresh proof of the owner.
async function deleteAuthAccount(
  d: Deps,
  req: OpenRequest<'DELETE /api/v2/auth/account'>,
  res: Reply<'DELETE /api/v2/auth/account'>,
) {
  const uid = signedInUserId(req);
  await requireStepUp(d, req, res);
  await d.account.removeAccount(uid, null);
  log.info(`[account] account ${uid} deleted itself`);
  req.session.destroy(() =>
    res.clearCookie(sessionCookieName(d.config), sessionCookieOptions(d.config)).json({ success: true }),
  );
}

// `current` (or the code with an active factor) is the step-up proof.
async function postAuthChangePassword(
  d: Deps,
  req: OpenRequest<'POST /api/v2/auth/change-password'>,
  res: Reply<'POST /api/v2/auth/change-password'>,
) {
  const { newPassword } = req.input;
  if (!newPassword) failDomain('invalid', 'all_fields_required');
  const uid = userId(req);
  if (uid == null) failDomain('not_signed_in', 'not_signed_in');
  await requireStepUp(d, req, res, req.session?.mustChangePassword === true ? 'password_change' : undefined);
  // Ends all accesses, including the own; the session is rebuilt afterwards.
  const account = await d.login.changeOwnPassword(uid, newPassword, req.input.passkeys_revoked === true);
  if (req.session?.userId && account) {
    await establishSession(
      d,
      req,
      {
        userId: uid,
        username: account.username,
        isAdmin: req.session.isAdmin === true,
        mustChangePassword: false,
      },
      d.config,
    );
    if (await d.account.openFactorRequired(uid, req.session.isAdmin === true))
      grantOnboardingProof(req, 'second_factor_setup', d.clock.now());
  }
  return {};
}

// Public; the throttle limits how many challenges an address creates.
async function postAuthPasskeyLoginOptions(d: Deps, req: OpenRequest<'POST /api/v2/auth/passkey/login/options'>) {
  const purpose = req.input.purpose === 'second_factor' ? 'second_factor' : 'login';
  const options = await d.factors.authenticationOptions(purpose);
  if (!options) failDomain('unavailable', 'passkey_without_domain');
  return { options };
}

/** The session for the browser; a token only on `with_token`, as the app needs it. */
async function postAuthPasskeyLogin(
  d: Deps,
  req: OpenRequest<'POST /api/v2/auth/passkey/login'>,
  res: Reply<'POST /api/v2/auth/passkey/login'>,
) {
  if (!deviceNameContentValid(req.input.label)) failDomain('invalid', 'device_name_invalid');
  const uid = await d.factors.verifyAuthentication(req.input.response, 'login');
  if (!uid) failDomain('not_signed_in', 'passkey_invalid');
  const user = await d.account.accountDetail(uid);
  if (!user) failDomain('not_signed_in', 'passkey_invalid');
  const locked = assertLoginAllowed(user);
  if (locked) failDomain(locked.kind, locked.code);
  reportLogin({ ip: req.ip, account: user.id, method: 'passkey' });
  await signedInResponses(d, req, res, user, req.input, req.input.with_token === true, req.input.request_key);
}
