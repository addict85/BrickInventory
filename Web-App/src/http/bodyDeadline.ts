/** How long a request without an account may take over its body. Set before every route, so a path outside the API
 * (CSP reports, one that does not exist) cannot hold a connection up to the server's own deadline of five minutes. */
import type { Request, Response, NextFunction } from 'express';
import { sendError } from './httpResponse';

/** Without an account it is at most 16 KB: whoever needs longer for that only holds a connection. */
const BODY_DEADLINE_MS = 10_000;
const clocks = new WeakMap<Request, NodeJS.Timeout>();

export function bodyDeadline(req: Request, res: Response, next: NextFunction): void {
  if (req.headers['transfer-encoding'] === undefined && !Number(req.headers['content-length'])) {
    next();
    return;
  }
  // Exception to the error path: the clock runs after next(), the chain has already moved on.
  const clock = setTimeout(() => {
    if (req.complete || req.socket.destroyed) return;
    // An answer that did not wait for the body (404, 401) leaves the connection waiting for the rest of it.
    if (res.headersSent) return void req.socket.destroy();
    res.setHeader('Connection', 'close');
    sendError(req, res, 'request_timeout', 'request_too_slow');
  }, BODY_DEADLINE_MS);
  clocks.set(req, clock);
  req.once('end', () => clearTimeout(clock));
  next();
}

/** Once the request has an account the server's own deadline applies: an upload takes as long as it takes. */
export function liftBodyDeadline(req: Request): void {
  clearTimeout(clocks.get(req));
}
