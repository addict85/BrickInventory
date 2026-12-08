/** Here we only read from the request and answer; the rules live in src/devices/deviceChallenge.ts. Browser sessions
 * stay with password and second factor: they have no keystore. */
import type { Request, Response, NextFunction } from 'express';
import { familyFrom, type StepAction } from '../../devices';
import { reportError } from '../../infra/error';
import { sendError } from '../../http/httpResponse';
import { isAdmin } from './login';
import type { AccountServices } from '../area';
import { routeForRequest } from '../../contract';

/** A bearer token without a session: that is how the app asks. If the request has both, the session applies (userIdTheRequest). */
export function isAppToken(req: Request): boolean {
  return !req.session?.userId && (req.headers.authorization ?? '').startsWith('Bearer ');
}

export function requireRelease(
  account: AccountServices,
  req: Request,
  res: Response,
  next: NextFunction,
  action: StepAction,
): void {
  void released(account, req, res, action).then(ok => {
    if (ok) next();
  });
}

/** Like requireRelease, as a value: for routes that only do more for administrators.
 * With `false` the rejection has already been sent. */
export async function released(
  account: AccountServices,
  req: Request,
  res: Response,
  action: StepAction,
): Promise<boolean> {
  if (!isAppToken(req)) return true;
  const f = familyFrom(req.apiUser);
  try {
    // Without a family (no created_at) there is no key: closed, not open.
    const p = f ? await account.checkApproval(f, action) : 'no_key';
    res.locals.stepRelease = p;
    if (p === 'released') return true;
    // Without a key a voucher step goes on: deleting can be undone, and revealing asks the route for
    // a proof instead (revealRelease.ts); the device lock alone proves nothing to the server.
    if (p === 'no_key' && action === 'voucher' && f) return true;
    sendError(req, res, 'forbidden', p === 'no_key' ? 'device_key_missing' : 'step_approval_required');
  } catch (e) {
    reportError('step-protection', e);
    sendError(req, res, 'unavailable', 'server_busy');
  }
  return false;
}

/** For read paths that show administrators more: an app token without release
 * sees there what every account sees instead of getting a rejection. */
export async function asAdmin(account: AccountServices, req: Request): Promise<boolean> {
  if (!isAdmin(req)) return false;
  if (!isAppToken(req)) return true;
  const f = familyFrom(req.apiUser);
  return !!f && (await account.checkApproval(f, 'admin')) === 'released';
}

/** Behind loginAtInbox, before reading the body. Which steps are protected is said by
 * the marker `step` on the contract; res.locals.step records what was released here,
 * so contractRouter checks at the route itself (a second line, in case the mapping here goes wrong). */
export function stepProtectionAtInbox(account: AccountServices) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const action = routeForRequest(req.method, req.baseUrl + req.path)?.step;
    res.locals.step = action ?? null;
    if (action) requireRelease(account, req, res, next, action);
    else next();
  };
}
