import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';

/** Every static request touches the disk (stat, read). The bound is far above what a page load
 * needs, so it only cuts a flood from one address; Caddy limits the sign-in paths separately. */
export function staticRateLimit(perMinute = 3000): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });
}
