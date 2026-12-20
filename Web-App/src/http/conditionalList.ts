/** Conditional GET for the lists the app keeps offline (contract: `conditional`). */
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

/** A strong tag of the exact body: two equal bodies give the same tag on every server instance. */
export function listTag(body: string): string {
  return `"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"`;
}

/** A proxy that compresses may suffix the tag (`"…-gzip"`) and send it back so; the body is the same. */
const ENCODING_SUFFIX = /-(?:gzip|br|zstd|deflate)$/;

/** Whether `If-None-Match` names [tag]: weak comparison, as RFC 9110 asks for GET. */
export function namesTag(header: string | undefined, tag: string): boolean {
  if (!header) return false;
  const own = tag.replace(/^"|"$/g, '');
  return header.split(',').some(part => {
    const t = part.trim();
    if (t === '*') return true;
    return t.replace(/^W\//, '').replace(/^"|"$/g, '').replace(ENCODING_SUFFIX, '') === own;
  });
}

/** Tags the route's JSON body as it goes out and answers 304 when the client already holds it. Only a 200 is
 * tagged: an error or an empty answer must never be taken for "unchanged". */
export function answerConditionally(req: Request, res: Response): void {
  const send = res.send.bind(res);
  res.send = (chunk?: unknown) => {
    if (typeof chunk !== 'string' || res.statusCode !== 200) return send(chunk);
    const tag = listTag(chunk);
    res.setHeader('ETag', tag);
    if (!namesTag(req.get('If-None-Match'), tag)) return send(chunk);
    res.status(304);
    res.removeHeader('Content-Type');
    res.end();
    return res;
  };
}
