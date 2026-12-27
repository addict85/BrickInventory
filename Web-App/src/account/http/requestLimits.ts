/** How much a request may carry and hold: the body by login state, uploads and streams and catalog pages
 * per account (src/http/accountLimit.ts). */
import express from 'express';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { toLargeId } from '../../infra/validate';
import { failDomain, type ErrorCode } from '../../infra/errorTexts';
import { sendError } from '../../http/httpResponse';
import { bodyProofHolds } from '../../http/bodyDigest';
import {
  ALL_ACCOUNTS,
  INSTANCE_WIDE,
  queueForPage,
  receiptsAccountSpace,
  type Gate,
  type HeavyRead,
} from '../../http/accountLimit';
import { FORM_ENVELOPE_BYTES, reserveUpload, type UploadLimits, type UploadSpace } from '../../http/fileUpload';
import { releaseOnClose } from '../../http/releaseOnClose';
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
 * JSON only: no page posts a form natively, and a form body is what a foreign site can send without CORS.
 * Path ids are checked by contractRouter('/api/v2'), those in body and query by the last step. */
export const readBody: RequestHandler[] = [
  onlyIf(anonymous, bodyDeadline),
  onlyIf(anonymous, express.json({ limit: '16kb' })),
  onlyIf(req => req.method === 'POST' && req.path === '/sets/partslist-pdf', express.json({ limit: '4mb' })),
  express.json({ limit: '256kb' }),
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

const BUSY_CODE: Record<Gate, ErrorCode> = {
  upload: 'upload_running',
  voucherPdf: 'upload_running',
  stream: 'too_many_connections',
  dataExport: 'too_many_requests',
  voucherExport: 'too_many_requests',
};

/** Heavy reads take a second or two: a place is free again soon. */
const BUSY_RETRY_S = 5;

/** Before receiving the body: at the limit the file is not even read. A gate with an instance-wide
 * limit answers 503 there: the account did nothing wrong, the server is busy. */
export function accountGate(kind: Gate) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const uid = userId(req);
    if (uid === null) return next();
    const own = await receiptsAccountSpace(kind, uid);
    if (!own)
      failDomain('too_many', BUSY_CODE[kind], BUSY_CODE[kind] === 'too_many_requests' ? { minutes: 1 } : undefined);
    const wide = INSTANCE_WIDE[kind];
    const all = wide ? await receiptsAccountSpace(kind, ALL_ACCOUNTS, wide) : () => {};
    if (!all) {
      own();
      res.setHeader('Retry-After', '60');
      failDomain('unavailable', 'server_busy');
    }
    const free = () => {
      own();
      all();
    };
    if (releaseOnClose(res, free)) next();
  };
}

/** Behind accountGate: books the announced bytes against the quotas until the response is done, before a byte is
 * received. An announcement no file of this route can have is refused before it is booked: it would fill the account's
 * quota without sending anything. Without a length the largest file counts. */
export function bookedUpload(maxFileBytes: number, config: UploadLimits, space: UploadSpace) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const length = Number(req.headers['content-length']) || maxFileBytes;
    if (length > maxFileBytes + FORM_ENVELOPE_BYTES) failDomain('too_large', 'file_too_large');
    if (releaseOnClose(res, await reserveUpload(length, config, space, userId(req) ?? undefined))) next();
  };
}

/** The heavy reads of one account a few at a time (src/http/accountLimit.ts, PAGE_QUEUE).
 * @param accountOf whose places a request takes; a guest's are those of the share's owner */
export function pageQueue(kind: HeavyRead, accountOf: (req: Request) => number | null = userId) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const account = accountOf(req);
    if (account === null) return next();
    const free = await queueForPage(account, kind);
    if (!free) {
      res.setHeader('Retry-After', String(BUSY_RETRY_S));
      failDomain('too_many', 'too_many_requests', { minutes: 1 });
    }
    // Whoever left while waiting no longer needs the page, and 'close' would not come again to free the slot.
    if (res.destroyed) return free();
    res.once('finish', free);
    res.once('close', free);
    next();
  };
}
