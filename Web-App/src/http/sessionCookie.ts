import type { CookieOptions, Request } from 'express';
import { cookieSafe, type AppConfig } from '../infra/config';

const NAME_TLS = '__Host-bim.sid';
const NAME_WITHOUT_TLS = 'bim.sid';

/** `__Host-` locks out neighboring subdomains; without TLS the browser would not accept it. */
export function sessionCookieName(config: Readonly<AppConfig>): string {
  return cookieSafe(config) ? NAME_TLS : NAME_WITHOUT_TLS;
}

/** For deleting too: without Secure the browser drops the delete. Strict: no foreign link carries the
 * session; mail links need none. */
export function sessionCookieOptions(config: Readonly<AppConfig>): CookieOptions & { path: '/' } {
  return { path: '/', httpOnly: true, sameSite: 'strict', secure: cookieSafe(config) };
}

/** Over http express-session sets no Secure cookie; the response says so instead of guessing "expired". */
export function cookieStaysFrom(req: Pick<Request, 'secure'>, config: Readonly<AppConfig>): boolean {
  return cookieSafe(config) && !req.secure;
}

/** Both names, and the guest cookie of a share (src/shares/http): every session cookie counts for the origin check. */
export function carriesSessionCookie(header: string): boolean {
  return /(?:^|;\s*)(?:__Host-)?bim\.(?:sid|share)=/.test(header);
}
