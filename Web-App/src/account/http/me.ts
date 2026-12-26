/** GET /auth/me: who is asking, by session or token. A refused token is thrown, so the answer goes
 * through the one error path (status by kind, request_id) like every other refusal. */
import type { Request, Response } from 'express';
import { rotationDue } from '../deviceAuth';
import { DomainError, failDomain } from '../../infra/errorTexts';
import { reportError } from '../../infra/error';
import { secondFactorRequired, markRotationDue } from './login';
import type { AccountEdge } from '../area';
import { proofRefusal } from './requestProof';

type CheckedToken = NonNullable<Awaited<ReturnType<AccountEdge['login']['checkToken']>>['user']>;

/** The released app reads `loggedIn` and `user` on a refusal too. */
const SIGNED_OUT = { loggedIn: false, user: null };

/** is_admin is the right of THIS token: with scope `app` always false. */
async function tokenView(d: AccountEdge, res: Response, u: CheckedToken) {
  const due = rotationDue(u, d.account.clock.now());
  const origin = d.login.proofOrigin();
  if (due) markRotationDue(res);
  return {
    loggedIn: true,
    user: {
      id: u.user_id,
      username: u.username,
      is_admin: u.is_admin === true,
      mustChangePassword: u.must_change_password === true,
      secondFactorRequired: await d.account.openFactorRequired(u.user_id, u.is_admin === true),
    },
    token_expires: u.expires_at,
    token_last_used: u.last_used,
    token_info: {
      scope: u.scope,
      expires_at: u.expires_at,
      hard_expires_at: u.hard_expires_at ?? null,
      never_expires: u.never_expires === true,
      rotated_at: u.rotated_at,
      rotation_due: due,
      ...(origin ? { request_proof_origin: origin } : {}),
    },
  };
}

async function sessionView(d: AccountEdge, req: Request, uid: number) {
  const user = await d.account.accountSummary(uid);
  if (!user) return null;
  return {
    loggedIn: true,
    user: {
      id: user.id,
      username: user.username,
      is_admin: user.is_admin,
      mustChangePassword: user.must_change_password,
      secondFactorRequired: await secondFactorRequired(d, req),
    },
  };
}

/** Session first, then the token; without either the browser gets 200 "not logged in". */
async function view(d: AccountEdge, req: Request, res: Response) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const session = req.session?.userId ? await sessionView(d, req, req.session.userId) : null;
  if (session) return session;
  if (!token) return SIGNED_OUT;
  const p = await d.login.checkToken(token, { ip: req.ip });
  const refusal = p.user ? await proofRefusal(d, req, token, p.user) : null;
  if (refusal) throw new DomainError('not_signed_in', refusal, undefined, SIGNED_OUT);
  if (p.user) return tokenView(d, res, p.user);
  // 429 instead of 401 when throttled: on 401 the app discards a token that may still be valid.
  if (p.reason === 'too_many_requests') throw new DomainError('too_many', p.reason, { minutes: 1 }, SIGNED_OUT);
  throw new DomainError('not_signed_in', p.reason ?? 'token_invalid', undefined, SIGNED_OUT);
}

/** A read error is not a logout: with 401 the app would discard its token. */
export function whoAmI(d: AccountEdge, req: Request, res: Response) {
  return view(d, req, res).catch((e: unknown) => {
    if (e instanceof DomainError) throw e;
    reportError('auth:me', e);
    return failDomain('unavailable', 'server_busy');
  });
}
