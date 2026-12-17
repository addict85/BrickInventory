/** The browser's device secret: 256 random bits in a long-lived cookie, so a sign-in from a browser
 * that signed in before raises no new-device notice (migration 0151). Only its hash is stored, and
 * the cookie carries it encrypted. */
import { randomBytes } from 'node:crypto';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { cookieSafe, type AppConfig } from '../../infra/config';
import { cookieStaysFrom } from '../../http/sessionCookie';
import { decryptCookie, encryptCookie } from '../../infra/secret';

const NAME_TLS = '__Host-device';
const NAME_WITHOUT_TLS = 'device';
/** The longest lifetime browsers accept for a cookie. */
const LIFETIME_MS = 400 * 86_400_000;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const PURPOSE = 'device';
const pending = new WeakMap<Response, string>();

function deviceCookieName(k: Readonly<AppConfig>): string {
  return cookieSafe(k) ? NAME_TLS : NAME_WITHOUT_TLS;
}

/** Strict and httpOnly like the session cookie: no foreign page carries it, no script reads it. */
function options(k: Readonly<AppConfig>): CookieOptions {
  return { path: '/', httpOnly: true, sameSite: 'strict', secure: cookieSafe(k), maxAge: LIFETIME_MS };
}

function fromHeader(header: string, name: string): string | null {
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) {
      // A plain secret is a cookie from before the encryption: still known, encrypted at the next sign-in.
      const value = part.slice(at + 1).trim();
      const secret = SECRET.test(value) ? value : decryptCookie(value, PURPOSE);
      return secret !== null && SECRET.test(secret) ? secret : null;
    }
  }
  return null;
}

/** Only the secret the browser sent, without making one: the login's "known device" check. */
export function sentDeviceSecret(req: Request, k: Readonly<AppConfig>): string | null {
  return fromHeader(String(req.headers?.cookie ?? ''), deviceCookieName(k));
}

/** The secret the browser sent, or a new one. Set again at every sign-in: a browser in use keeps
 * its cookie past the 400 days and stays known. Not over http where it would need Secure, like the
 * session cookie: the browser would drop it. */
export function deviceSecret(req: Request, k: Readonly<AppConfig>): string {
  const secret =
    fromHeader(String(req.headers?.cookie ?? ''), deviceCookieName(k)) ?? randomBytes(32).toString('base64url');
  if (req.res && !cookieStaysFrom(req, k)) pending.set(req.res, encryptCookie(secret, PURPOSE));
  return secret;
}

/** Mounted before the session middleware, so its hook runs after express-session's: the session
 * cookie stays the first Set-Cookie, which clients and tools that read only one still take. */
export function deviceCookieWriter(k: Readonly<AppConfig>) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const writeHead = res.writeHead;
    res.writeHead = function (this: Response, ...args: unknown[]) {
      const sealed = pending.get(res);
      if (sealed) res.cookie(deviceCookieName(k), sealed, options(k));
      return (writeHead as (...a: unknown[]) => Response).apply(this, args);
    } as Response['writeHead'];
    next();
  };
}
