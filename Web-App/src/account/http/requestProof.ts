/** Here we only read the proof header and answer; the rule lives in src/devices/requestProof.ts. Every path that
 * accepts a bearer token asks here, so a bound family has no unsigned way in; only logout stays unsigned
 * (it can only end the access). */
import type { Request } from 'express';
import { familyFrom, type Proof } from '../../devices';
import { bodyProofHolds, PROOF_HEADER } from '../../http/bodyDigest';
import { REQUEST_PROOF } from '../../contract/device';
import { tokenDigest } from '../deviceToken';
import type { AccountServices } from '../area';

export type ProofRefusal = 'request_proof_required' | 'request_proof_invalid';

const FIELDS: Record<keyof Proof, RegExp> = REQUEST_PROOF.fields;

/** `[v=2;]ts=…;nonce=…;body=…;sig=…`, each field at most once, all but `v` required; anything else is
 * malformed, not missing. */
function readProof(raw: string | string[] | undefined): Proof | 'malformed' | null {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') return 'malformed';
  const seen = new Map<string, string>();
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || seen.has(name) || !Object.hasOwn(FIELDS, name)) return 'malformed';
    if (!FIELDS[name as keyof Proof].test(value)) return 'malformed';
    seen.set(name, value);
  }
  const [ts, nonce, body, sig] = (['ts', 'nonce', 'body', 'sig'] as const).map(n => seen.get(n));
  if (!ts || !nonce || !body || !sig) return 'malformed';
  return { ...(seen.has('v') ? { v: 2 as const } : {}), ts: Number(ts), nonce, body, sig };
}

/** null when the request may go on; a body still flowing is checked again before the route. */
export async function proofRefusal(
  account: AccountServices,
  req: Request,
  token: string,
  user: { user_id: number; created_at?: unknown },
): Promise<ProofRefusal | null> {
  const f = familyFrom(user as { user_id: number; created_at?: string | Date });
  // Without a family there is no request key either.
  if (!f) return null;
  const proof = readProof(req.headers[PROOF_HEADER]);
  const r = await account.checkRequestProof(f, {
    method: req.method,
    target: req.originalUrl,
    tokenDigest: tokenDigest(token),
    contentType: (req.headers['content-type'] ?? '').trim().toLowerCase(),
    proof,
  });
  if (r === 'unbound') return null;
  if (r === 'missing' || r === 'key_missing') return 'request_proof_required';
  if (r === 'invalid' || typeof proof !== 'object' || proof === null) return 'request_proof_invalid';
  req.expectedBodyDigest = Buffer.from(proof.body, 'base64url');
  return bodyProofHolds(req) === false ? 'request_proof_invalid' : null;
}
