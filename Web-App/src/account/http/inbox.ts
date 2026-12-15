/** The guards of the API entrance: who may pass without login, the blocks before a password change or a
 * missing second factor, and requireToken/requireApiAdmin, which bundle login and is_admin so no admin
 * endpoint omits the check. The entrance (startup/app.ts) and every router take the same ones. */
import type { Request, Response, NextFunction } from 'express';
import { errorMessage } from '../../infra/error';
import { log } from '../../infra/log';
import { DomainError, failDomain } from '../../infra/errorTexts';
import { guard } from '../../http/contractRouter';
import type { Viewer } from '../../household';
import type { AccountServices } from '../area';
import { loginOrTokenGuard, requestUserId, sendTokenRejection, secondFactorRequired } from './login';
import { requireRelease } from './stepGuard';
import { proofRefusal } from './requestProof';

/** Who is asking and which accounts they chose; the service resolves the scope. */
export const viewOf = (req: AuthedRequest & { queryArgs: { accounts?: string | undefined } }): Viewer => ({
  user: req.apiUser.user_id,
  accounts: req.queryArgs.accounts,
});

export function bearerToken(req: { headers: { authorization?: string | undefined } }): string | null {
  const auth = req.headers.authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7) : null;
}

/** Everything else requires login right at the entrance: a new route that forgets its own protection is thereby closed,
 * not open. Exact paths instead of patterns, so the Caddyfile (`@anmeldung`) and the app's sign-in screens can be held
 * against this list (test/security/public-entrance-db.test.js). */
export const PUBLIC_ROUTES: ReadonlyArray<string> = [
  'GET /settings/theme',
  // The login page uses it to check what is still missing before the first account.
  'GET /setup/state',
  'GET /auth/me',
  'GET /auth/registration-status',
  'POST /auth/login',
  'POST /auth/logout',
  'POST /auth/qr-login',
  'POST /auth/qr-login/collect',
  'POST /auth/qr-login/discard',
  'POST /auth/register',
  'POST /auth/forgot-password',
  'POST /auth/reset-password',
  'POST /auth/resend-confirmation',
  'POST /auth/confirm-email',
  'POST /auth/confirm-email/preview',
  // Checks itself: an unlimited token after the mandatory deadline only applies there.
  'POST /auth/rotate-token',
  'POST /auth/cancel-takeover',
  'POST /auth/approve-login',
  'POST /auth/email-not-me',
  'POST /auth/lock-account',
  'POST /auth/passkey/login',
  'POST /auth/passkey/login/options',
  // The guest of a read-only share has no account; the routes check the guest session themselves.
  'POST /share/open',
  'POST /share/confirm',
  'POST /share/logout',
  'GET /share/info',
  'GET /share/sets',
  'GET /share/stats',
  'GET /share/parts',
  'GET /share/parts/stats',
  'GET /share/parts/colors',
  'GET /share/parts/categories',
  'GET /share/parts/manual',
  'GET /share/minifigs',
  'GET /share/minifigs/stats',
  'GET /share/minifigs/manual',
  'GET /share/wanted',
  'GET /share/finances',
  'GET /share/finances/sets',
  'GET /share/finances/parts',
  'GET /share/finances/minifigs',
  'GET /share/finances/overview',
];
const PUBLIC = new Set(PUBLIC_ROUTES);

/** `path` relative to /api/v2, where the entrance is mounted; HEAD counts as GET because Express answers
 * it with the GET route. */
/** The guest's detail reads, one segment per path argument; the guard checks the guest session. */
const GUEST_DETAIL =
  /^\/share\/(sets\/[^/]+(\/price-history|\/acquisitions|\/(instructions|uploads)\/\d+)?|parts\/[^/]+\/[^/]+|minifigs\/[^/]+|wanted\/[^/]+)$/;

export function isPublicRoute(method: string, path: string): boolean {
  const m = method === 'HEAD' ? 'GET' : method;
  return PUBLIC.has(`${m} ${path}`) || (m === 'GET' && GUEST_DETAIL.test(path));
}

/** Start password or one set by an administrator: until it is replaced, only the change works.
 * The server only accepts the device key right after login, so here as well. */
const BEFORE_SWITCH = /^\/(auth\/(change-password|logout)|device\/key)$/;
/** An administrator without a second factor only gets as far as setting it up. */
const TO_SETUP: ReadonlyArray<readonly [string, RegExp]> = [
  ['GET', /^\/auth\/(me|second-factor)$/],
  ['POST', /^\/auth\/(change-password|second-factor\/(setup|confirm))$/],
  // Setting it up in the app requires the step guard (src/account/http/stepGuard.ts).
  ['POST', /^\/device\/(key|step\/(challenge|approval))$/],
];

/** The guards of the entrance, built from the account services: the entrance
 * (startup/app.ts) and every router take the same ones. */
export function guardFor(account: AccountServices) {
  return { ...inboxFor(account), ...tokenGuardFor(account), requireLoginOrToken: loginOrTokenGuard(account) };
}

function inboxFor(account: AccountServices) {
  /** Sessions from before the field ask the database once and remember it. */
  async function switchMust(req: Request): Promise<boolean> {
    if (!req.session?.userId) return req.apiUser?.must_change_password === true;
    req.session.mustChangePassword ??= await account.passwordSwitchDue(req.session.userId);
    return req.session.mustChangePassword;
  }

  async function loginAtInbox(req: Request, res: Response, next: NextFunction) {
    if (isPublicRoute(req.method, req.path)) return next();
    if (req.session?.userId) {
      req.apiUser = {
        user_id: req.session.userId,
        is_admin: !!req.session.isAdmin,
        ...(req.session.username ? { username: req.session.username } : {}),
      };
    } else {
      // A read error is not an invalid login: a 401 would sign the app out.
      const uid = await requestUserId(account, req);
      if (!uid) return sendTokenRejection(req, res);
      req.tokenUserId = uid;
    }
    return inboundLock(req, res, next);
  }

  /** The blocks "password change required" and "second factor mandatory" for an already
   * recognized user. Files and image proxy hang in front of it too, because they sit before the
   * entrance and would otherwise slip past both rules. */
  async function inboundLock(req: Request, _res: Response, next: NextFunction) {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (!(method === 'POST' && BEFORE_SWITCH.test(req.path)) && (await switchMust(req)))
      failDomain('forbidden', 'password_change_required');
    if (!TO_SETUP.some(([m, re]) => m === method && re.test(req.path)) && (await secondFactorRequired(account, req)))
      failDomain('forbidden', 'second_factor_mandatory');
    next();
  }

  return { loginAtInbox, inboundLock };
}

function tokenGuardFor(account: AccountServices) {
  const requireToken = guard<AuthedRequest>((req, _res, next) => {
    // Already checked at the entrance: no second database access.
    if (req.apiUser) return next();
    if (req.session?.userId) {
      req.apiUser = {
        user_id: req.session.userId,
        is_admin: !!req.session.isAdmin,
        ...(req.session.username ? { username: req.session.username } : {}),
      };
      return next();
    }
    const token = bearerToken(req);
    account
      .userForToken(token, { ip: req.ip })
      .then(async user => {
        if (!user || !token) return next(new DomainError('not_signed_in', 'token_invalid'));
        const refusal = await proofRefusal(account, req, token, user);
        if (refusal) return next(new DomainError('not_signed_in', refusal));
        req.apiUser = { ...user, is_admin: user.is_admin === true };
        next();
      })
      .catch((e: unknown) => {
        // A failed check is no verdict on the token: a 401 would sign the app out (requestUserId).
        log.error(`[auth] token check in requireToken failed, answered 503 instead of 401: ${errorMessage(e)}`);
        next(new DomainError('unavailable', 'server_busy'));
      });
  });

  return {
    requireToken,
    /** Without system frame: whoever goes through accounts enters it in the service (src/account/context.ts). */
    requireApiAdmin: guard<AuthedRequest>((req, res, next) => {
      requireToken(req, res, (e?: unknown) => {
        if (e) return next(e);
        if (!req.apiUser?.is_admin) return next(new DomainError('forbidden', 'admins_only'));
        // Here instead of in a path list: this way no administrator route gets past the device lock.
        requireRelease(account, req, res, next, 'admin');
      });
    }),
  };
}
