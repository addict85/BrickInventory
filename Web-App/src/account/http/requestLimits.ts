/** How much a request may carry and hold: the body by login state, uploads and streams and catalog pages
 * per account (src/http/accountLimit.ts). */
import express from 'express';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { toLargeId } from '../../infra/validate';
import { failDomain } from '../../infra/errorTexts';
import { sendError } from '../../http/httpResponse';
import { bodyProofHolds } from '../../http/bodyDigest';
import { queueForPage, receiptsAccountSpace, type Gate } from '../../http/accountLimit';
import { userId } from './login';

const onlyIf =
  (expected: (req: Request) => boolean, step: RequestHandler): RequestHandler =>
  (req, res, next) =>
    expected(req) ? step(req, res, next) : next();
const anonymous = (req: Request) => userId(req) === null;

/** Without an account it is at most 16 KB: whoever needs longer for that only holds
 * a connection. Signed in, the server's deadline applies (uploads). */
const BODY_DEADLINE_MS = 10_000;
function bodyDeadline(req: Request, res: Response, next: NextFunction) {
  if (req.complete) return next();
  // Exception to the error path: the clock runs after next(), the chain has already moved on.
  const clock = setTimeout(() => {
    if (req.complete || res.headersSent) return;
    res.setHeader('Connection', 'close');
    sendError(req, res, 'request_timeout', 'request_too_slow');
  }, BODY_DEADLINE_MS);
  res.once('close', () => clearTimeout(clock));
  req.once('end', () => clearTimeout(clock));
  next();
}

/** Behind loginAtInbox: without an account (login, registration, reset)
 * 16 KB suffice, otherwise 256 KB; only the PDF job carries the whole part list.
 * Path ids are checked by vertragsRouter('/api/v2'), those in body and query by the last step. */
export const readBody: RequestHandler[] = [
  onlyIf(anonymous, bodyDeadline),
  onlyIf(anonymous, express.json({ limit: '16kb' })),
  onlyIf(anonymous, express.urlencoded({ extended: true, limit: '16kb' })),
  onlyIf(req => req.method === 'POST' && req.path === '/sets/partslist-pdf', express.json({ limit: '4mb' })),
  express.json({ limit: '256kb' }),
  express.urlencoded({ extended: true, limit: '256kb' }),
  (req, _res, next) => {
    if (req.body === undefined) req.body = {};
    next();
  }, // Express 5: otherwise undefined
  (req, _res, next) => {
    if (toLargeId(req.body) || toLargeId(req.query)) failDomain('invalid', 'id_invalid');
    next();
  },
  // A parsed body is complete here; a multipart body is checked before its route (contractRouter).
  (req, _res, next) => {
    if (bodyProofHolds(req) === false) failDomain('not_signed_in', 'request_proof_invalid');
    next();
  },
];

/** Before receiving the body: at the limit the file is not even read. */
export function accountGate(kind: Gate) {
  return (req: Request, res: Response, next: NextFunction) => {
    const uid = userId(req);
    if (uid === null) return next();
    const free = receiptsAccountSpace(kind, uid);
    if (!free) failDomain('too_many', kind === 'stream' ? 'too_many_connections' : 'upload_running');
    res.once('finish', free); // an immediately following upload would otherwise arrive before 'close'
    res.once('close', free);
    next();
  };
}

/** Catalog pages of one account one after the other (src/http/accountLimit.ts, PAGE_QUEUE). */
export async function pageQueue(req: Request, res: Response, next: NextFunction) {
  const uid = userId(req);
  if (uid === null) return next();
  const free = await queueForPage(uid);
  if (!free) failDomain('too_many', 'too_many_requests', { minutes: 1 });
  // Whoever left while waiting no longer needs the page, and 'close' would not come again to free the slot.
  if (res.destroyed) return free();
  res.once('finish', free);
  res.once('close', free);
  next();
}
