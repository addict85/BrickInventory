import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';

/** POST routes that answer without an account (sign-in, registration, reset, share codes): most of them check a
 * password or a signature. 120 per minute leave room for a household behind one address and for the QR sign-in,
 * which asks every two seconds, not for a password list. In front of everything that reads the database or the
 * body, so a flood costs next to nothing; the throttles per account and name behind it stay the finer ones. */
export function openPostLimit(
  isOpen: (method: string, path: string) => boolean,
  refuse: RequestHandler,
  perMinute = 120,
): RequestHandler {
  const limit = rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: refuse,
  });
  return (req, res, next) => (req.method === 'POST' && isOpen(req.method, req.path) ? limit(req, res, next) : next());
}

/** Every static request touches the disk (stat, read). The bound is far above what a page load
 * needs, so it only cuts a flood from one address; the open POST routes have their own, tighter one. */
export function staticRateLimit(perMinute = 3000): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });
}
