/** SHA-256 over the body bytes exactly as they arrive, for the request proof (src/account/http/requestProof.ts).
 * It taps the stream where the HTTP parser feeds it, so JSON, forms and multipart are hashed alike and no consumer
 * has to cooperate. Installed as the first middleware: later, bytes may already sit in the stream's buffer. */
import { createHash, timingSafeEqual, type Hash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { REQUEST_PROOF } from '../contract/device';

/** Lower case, as Node delivers header names. */
export const PROOF_HEADER = REQUEST_PROOF.header.toLowerCase();

interface Tap {
  hash: Hash;
  digest: Buffer | null;
}
const taps = new WeakMap<Request, Tap>();

export function bodyDigestTap(req: Request, _res: Response, next: NextFunction): void {
  // Something already read or buffered means bytes the hash missed: no tap, and the proof then fails closed.
  if (req.headers[PROOF_HEADER] !== undefined && req.readableLength === 0 && !req.complete) {
    const tap: Tap = { hash: createHash('sha256'), digest: null };
    const push = req.push.bind(req);
    req.push = (chunk: unknown, encoding?: BufferEncoding) => {
      if (chunk === null) tap.digest ??= tap.hash.digest();
      else if (!tap.digest)
        tap.hash.update(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : (chunk as Uint8Array));
      return push(chunk, encoding);
    };
    taps.set(req, tap);
  }
  next();
}

/** The digest once the body is complete; `pending` while it still flows, `unknown` without a tap. */
function bodyDigest(req: Request): Buffer | 'pending' | 'unknown' {
  const tap = taps.get(req);
  if (!tap) return 'unknown';
  return tap.digest ?? 'pending';
}

/** Does the body match the digest a valid proof named? `pending` until the body has been read;
 * the route checks again right before its handler (contractRouter). */
export function bodyProofHolds(req: Request): boolean | 'pending' {
  const expected = req.expectedBodyDigest;
  if (!expected) return true;
  const d = bodyDigest(req);
  if (d === 'pending') return 'pending';
  return d !== 'unknown' && d.length === expected.length && timingSafeEqual(d, expected);
}
