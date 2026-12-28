import type { Request } from 'express';

/** One answer for session, app token and API user: throttle, guards and routes must agree on who
 * asks, or a budget could be charged to one account while the route serves another. */
export function userId(req: Request): number | null {
  const raw = req.session?.userId ?? req.tokenUserId ?? req.apiUser?.user_id;
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** A page in a browser: the session's cookie, no app token and no app's version header. */
export function signedInByCookie(req: Request): boolean {
  return req.session?.userId != null && req.tokenUserId == null && req.headers['x-app-api'] === undefined;
}

/** If the login is missing behind a guard, the wiring is wrong, not
 * the request — better than `userId(req)!` everywhere. */
export function signedInUserId(req: Request): number {
  const id = userId(req);
  if (id == null) {
    throw new Error('signedInUserId without a login — the route stands before its guard');
  }
  return id;
}
