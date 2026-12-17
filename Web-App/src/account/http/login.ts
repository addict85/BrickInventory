/** Here we only read from the request and write into the response; the
 * rules live in src/account/loginCheck.ts and loginLimiter.ts. */
import type { Request, Response, NextFunction } from 'express';
import { rotationDue, deviceSummary } from '../deviceAuth';
import type { LoginResult } from '../loginCheck';
import { createHash } from 'node:crypto';
import { errorMessage, reportAndDeliver } from '../../infra/error';
import { DomainError } from '../../infra/errorTexts';
import { log } from '../../infra/log';
import { userId, signedInUserId } from '../../http/userId';
import { sendError } from '../../http/httpResponse';
import { attempts } from '../../infra/result';
import type { AccountServices } from '../area';
import { deviceSecret, sentDeviceSecret } from './deviceCookie';
import type { AppConfig } from '../../infra/config';
import { bodyProofHolds } from '../../http/bodyDigest';
import { proofRefusal } from './requestProof';

/** Until the factor is set up only this works (loginAtInbox); the rule lives in openFactorRequired. */
export async function secondFactorRequired(account: AccountServices, req: Request): Promise<boolean> {
  const uid = userId(req);
  const admin = req.session?.userId ? !!req.session.isAdmin : !!req.apiUser?.is_admin;
  return uid !== null && (await account.openFactorRequired(uid, admin));
}

/** The one place that tells an app to swap its token; the value is the released app's wire word. */
export function markRotationDue(res: Response): void {
  res.setHeader('X-Token-Rotation', 'faellig');
}

/** req.ip instead of X-Forwarded-For: Express only evaluates the header when it comes from a trusted proxy. */
export function address(req: Request): string {
  return req.ip || req.socket?.remoteAddress || '?';
}

export function login(
  account: AccountServices,
  config: Readonly<AppConfig>,
  req: Request,
  username: string | null | undefined,
  password: string | null | undefined,
  code?: string | number | null | undefined,
  passkeyResponse?: unknown,
): Promise<LoginResult> {
  const device = sentDeviceSecret(req, config);
  return account.checkCredentials({ ip: address(req), device }, username, password, code, passkeyResponse);
}

/** New session id against session fixation; save immediately so the next request already knows the new id.
 * The saved row raises a new-device notice in the database; the device cookie lets it drop that again. */
export async function establishSession(
  account: AccountServices,
  req: Request,
  data: {
    userId: number;
    username: string;
    isAdmin: boolean;
    mustChangePassword?: boolean;
  },
  config: Readonly<AppConfig>,
): Promise<void> {
  await saveNewSession(account, req, data);
  if (!req.sessionID) return;
  // A failure keeps the notice: a mail too many rather than a sign-in unreported.
  await attempts('login:known-device', account.confirmDevice(req.sessionID, deviceSecret(req, config)));
}

async function saveNewSession(
  account: AccountServices,
  req: Request,
  data: Parameters<typeof establishSession>[2],
): Promise<void> {
  // Without an answer 0: when in doubt, the comparison signs out the next request.
  const sessionVersion =
    (await account.sessions
      .versionFromDb(data.userId)
      .catch(reportAndDeliver<number | null>('login:sessionVersion', 0))) ?? 0;
  const device = deviceSummary(req.get?.('user-agent'));
  const extra = { signedInAt: account.clock.now(), sessionVersion, ...(device ? { device } : {}) };
  return new Promise((resolve, reject) => {
    if (!req.session?.regenerate) {
      // Only in tests without express-session: in operation the middleware sits in front.
      if (!req.session) req.session = {} as typeof req.session;
      Object.assign(req.session, data, extra);
      return resolve(undefined);
    }
    req.session.regenerate((err?: Error) => {
      if (err) return reject(err);
      Object.assign(req.session, data, extra);
      req.session.save((e2?: Error) =>
        e2
          ? reject(e2)
          : attempts('login:limit-sessions', account.sessions.limit(data.userId, req.sessionID)).then(() =>
              resolve(undefined),
            ),
      );
    });
  });
}

/** A failed check is no verdict on the token: a 401 would sign the app out and delete a valid access.
 * The step goes to the log (never the token), the request ends as 503 and the app tries again. */
async function unanswered<T>(step: string, check: Promise<T>): Promise<T> {
  try {
    return await check;
  } catch (e) {
    log.error(`[auth] ${step} failed, answered 503 instead of 401: ${errorMessage(e)}`);
    throw new DomainError('unavailable', 'server_busy');
  }
}

/** The whole user, not only the id: otherwise a handler would not know whether
 * it is an administrator. ?token= does not count, only the Authorization header. */
export async function requestUserId(account: AccountServices, req: Request): Promise<number | null> {
  if (req.session?.userId) return req.session.userId;
  const auth = req.headers.authorization || '';
  const token: string | null = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  const check = await unanswered('token lookup', account.checkToken(token, { ip: req.ip }));
  if (check.reason) req.tokenRejection = check.reason;
  const refusal = check.user ? await unanswered('request proof', proofRefusal(account, req, token, check.user)) : null;
  if (refusal) {
    // The path, never the query or the proof: an image proxy query names a foreign address.
    log.warn(`[auth] request proof refused (${refusal}): ${req.method} ${req.path}`);
    req.tokenRejection = refusal;
  }
  const user = refusal ? null : check.user;
  // The notice travels with every response; the app then swaps by itself.
  if (user && rotationDue(user, account.clock.now()) && req.res) markRotationDue(req.res);
  if (user) req.apiUser = { ...user, is_admin: !!user.is_admin };
  return user ? user.user_id : null;
}

/** 429 instead of 401: on 401 the app may discard the access, and it may still be valid. */
export function sendTokenRejection(req: Request, res: Response): void {
  if (req.tokenRejection === 'too_many_requests') sendError(req, res, 'too_many', 'too_many_requests', { minutes: 1 });
  else sendError(req, res, 'not_signed_in', req.tokenRejection ?? 'not_signed_in');
}

/** @param opts.timeoutMs Answers with 503 after this time: the progress
 *   channel should not pile up when the database is full. */
export function loginOrTokenGuard(account: AccountServices, opts: { timeoutMs?: number } = {}) {
  return async function requireLoginOrToken(req: Request, res: Response, next: NextFunction) {
    if (req.session?.userId || req.tokenUserId) return next();
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          if (!res.headersSent) sendError(req, res, 'unavailable', 'server_busy');
        }, opts.timeoutMs)
      : null;
    let uid: number | null = null;
    let failed = false;
    try {
      uid = await requestUserId(account, req);
    } catch (_) {
      // Already logged with its step; a 401 here would sign the app out.
      failed = true;
    }
    if (timer) clearTimeout(timer);
    if (res.headersSent) return; // the timeout was faster
    if (failed) return sendError(req, res, 'unavailable', 'server_busy');
    // Images and files have no body and no contract route that would check one later.
    if (uid && bodyProofHolds(req) !== true) req.tokenRejection = 'request_proof_invalid';
    else if (uid) {
      req.tokenUserId = uid;
      return next();
    }
    return sendTokenRejection(req, res);
  };
}

/** The computation lives in src/http/userId: the throttle there needs it too,
 * and infra may not import an HTTP layer. The name stays here for the routes. */
export { userId, signedInUserId };

/** Session OR token: `req.session.username` is undefined for token requests. */
export function userName(req: Request): string | null {
  return req.session?.username ?? req.apiUser?.username ?? null;
}

/** For steps that only work with a browser session. */
export function perSession(req: Request): boolean {
  return !!req.session?.userId;
}

export function isAdmin(req: Request): boolean {
  if (req.session?.isAdmin) return true;
  return !!req.apiUser?.is_admin;
}

export function ipThrottle(account: AccountServices, bucket: string, max: number, windowMs: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const st = await account.countRequest(bucket, address(req), windowMs);
    if (st.count > max) return sendError(req, res, 'too_many', 'too_many_requests', { minutes: st.waitMin });
    next();
  };
}

/** Brake key of the access: the session (hashed, the id is a secret)
 * or the token family; every successor inherits `created_at` on the swap. */
export function accessOf(req: Request): string {
  if (req.session?.userId)
    return `s:${createHash('sha256')
      .update(String(req.sessionID ?? ''))
      .digest('hex')
      .slice(0, 16)}`;
  const since = req.apiUser?.created_at;
  return `t:${since ? new Date(since).getTime() : '?'}`;
}
