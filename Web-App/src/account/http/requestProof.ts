/** Here we only read the proof header and answer; the rule lives in src/devices/requestProof.ts. Every path that
 * accepts a bearer token asks here, so a bound family has no unsigned way in; only logout stays unsigned
 * (it can only end the access). */
import type { Request } from 'express';
import { familyFrom } from '../../devices';
import { bodyProofHolds, PROOF_HEADER } from '../../http/bodyDigest';
import { readProof } from '../../http/requestProofHeader';
import { appApiLevel } from '../../http/apiVersion';
import { tokenDigest } from '../deviceAuth';
import type { AccountEdge } from '../area';

export type ProofRefusal = 'request_proof_required' | 'request_proof_invalid';

/** null when the request may go on; a body still flowing is checked again before the route. */
export async function proofRefusal(
  d: AccountEdge,
  req: Request,
  token: string,
  user: { user_id: number; created_at?: unknown },
): Promise<ProofRefusal | null> {
  const f = familyFrom(user as { user_id: number; created_at?: string | Date });
  // Without a family there is no request key either.
  if (!f) return null;
  const proof = readProof(req.headers[PROOF_HEADER]);
  const r = await d.login.checkRequestProof(f, {
    method: req.method,
    target: req.originalUrl,
    tokenDigest: tokenDigest(token),
    contentType: (req.headers['content-type'] ?? '').trim().toLowerCase(),
    appApi: appApiLevel(req),
    proof,
  });
  if (r === 'unbound') return null;
  if (r === 'missing' || r === 'key_missing') return 'request_proof_required';
  if (r === 'invalid' || typeof proof !== 'object' || proof === null) return 'request_proof_invalid';
  req.expectedBodyDigest = Buffer.from(proof.body, 'base64url');
  return bodyProofHolds(req) === false ? 'request_proof_invalid' : null;
}
