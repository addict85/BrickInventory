/** The guest's credential at the HTTP edge: an httpOnly cookie in the browser, `Authorization: Share …`
 * from the app. The guard finds the share and runs the rest of the request under the share proof. */
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { cookieSafe, type AppConfig } from '../../infra/config';
import { asWebRequest } from '../../infra/accountContext';
import { DomainError } from '../../infra/errorTexts';
import { decryptCookie, encryptCookie } from '../../infra/secret';
import { guard } from '../../http/contractRouter';
import type { SharesServices } from '../area';
import type { Guest } from '../guest';
import type { ShareView } from '../rules';

export type GuestRequest = Request & { guest: Guest };

const NAME_TLS = '__Host-bim.share';
const NAME_WITHOUT_TLS = 'bim.share';
const PURPOSE = 'share-guest';

export function guestCookieName(k: Readonly<AppConfig>): string {
  return cookieSafe(k) ? NAME_TLS : NAME_WITHOUT_TLS;
}

/** Strict and httpOnly like the session cookie; it ends with the share at the latest. */
export function guestCookieOptions(k: Readonly<AppConfig>, until?: Date): CookieOptions {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: cookieSafe(k),
    ...(until ? { expires: until } : {}),
  };
}

/** Encrypted: the database holds only the hash, the cookie jar should not hold more. */
export function guestCookieValue(secret: string): string {
  return encryptCookie(secret, PURPOSE);
}

function fromCookie(header: string, name: string): string | null {
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function guestCredential(req: Request, k: Readonly<AppConfig>): string | null {
  const auth = String(req.headers.authorization ?? '');
  if (auth.startsWith('Share ')) return auth.slice(6).trim();
  const sealed = fromCookie(String(req.headers.cookie ?? ''), guestCookieName(k));
  return sealed === null ? null : decryptCookie(sealed, PURPOSE);
}

/** Only this frame reaches the owner's rows: the account of a session in the same browser does not
 * travel along, the source is replaced by the guest alone. */
export function guestGuard(
  shares: Pick<SharesServices, 'guestSession' | 'guestBudget'>,
  k: Readonly<AppConfig>,
  view?: ShareView,
  o: { ranged?: boolean; heavy?: boolean } = {},
) {
  return guard<GuestRequest>((req: Request, res: Response, next: NextFunction) => {
    shares.guestSession(guestCredential(req, k)).then(async g => {
      if (view && !g.views.includes(view)) return next(new DomainError('forbidden', 'share_view_not_allowed'));
      // A PDF viewer reads a file in many Range requests; only the first fetch counts, or one large
      // instruction would use up the budget of every guest of the share. A file costs no query.
      const continued = o.ranged === true && req.headers.range !== undefined;
      const waitSec = continued ? null : await shares.guestBudget(g, o.heavy === true);
      if (waitSec !== null) {
        res.setHeader('Retry-After', String(waitSec));
        return next(
          new DomainError('too_many', 'too_many_requests', { minutes: Math.max(1, Math.ceil(waitSec / 60)) }),
        );
      }
      (req as GuestRequest).guest = g;
      asWebRequest({ guest: { owner: g.owner, share: g.share, secret: g.secret } }, () => next());
    }, next);
  });
}

type Step = (req: Request, res: Response, next: NextFunction) => unknown;

/** Runs Express steps one after another; a step that throws or rejects ends in `next(e)`. */
function inSequence(steps: Step[], req: Request, res: Response, next: NextFunction): void {
  const at =
    (i: number) =>
    (e?: unknown): void => {
      const step = steps[i];
      if (e || !step) {
        next(e);
        return;
      }
      Promise.resolve()
        .then(() => step(req, res, at(i + 1)))
        .catch(next);
    };
  at(0)();
}

/** Images for a guest: catalog files and the image proxy, as the owner would get them, under the share
 * proof. A request with its own session or token keeps the login steps; so does one without a guest. */
export function loginOrGuest(shares: Pick<SharesServices, 'guestSession'>, k: Readonly<AppConfig>, login: Step[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const secret = guestCredential(req, k);
    if (!secret || req.session?.userId || String(req.headers.authorization ?? '').startsWith('Bearer ')) {
      inSequence(login, req, res, next);
      return;
    }
    shares.guestSession(secret).then(g => {
      res.locals.imageUser = g.owner;
      res.locals.imageBudgetKey = `share:${g.share}`;
      asWebRequest({ guest: { owner: g.owner, share: g.share, secret: g.secret } }, () => next());
    }, next);
  };
}
