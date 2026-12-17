/** Request signing of the app (cf. RFC 9449, DPoP): a token family with a request key needs a signature of that
 * key on every bearer request, so a token copied off the device (backup, proxy log) opens nothing without the
 * keystore. The key lives in the TEE without a lock requirement: background work signs while the device is locked. */
import { verify } from 'node:crypto';
import { attestationRejected, attestedKey, KEY_DEADLINE_S, readKey, type Registration } from './deviceChallenge';
import type { Family } from './repository/deviceKeys';
import type { DevicesContext } from './context';
import { failDomain } from '../infra/errorTexts';

/** Allowed clock skew in either direction; a nonce is kept until no proof with its time can apply any more. */
const PROOF_WINDOW_S = 120;

export interface Proof {
  /** 2 signs the Content-Type too; absent is version 1, which released apps still send. */
  v?: 2;
  /** Unix seconds of the device (corrected by the server's Date header). */
  ts: number;
  nonce: string;
  /** SHA-256 of the exact body bytes, Base64url without padding; that of nothing for a request without body. */
  body: string;
  /** SHA256withECDSA, DER, Base64. */
  sig: string;
}

export interface SignedRequest {
  method: string;
  /** Path and query as on the request line. */
  target: string;
  /** SHA-256 hex of the bearer token: a proof applies only together with its token. */
  tokenDigest: string;
  /** The Content-Type header, trimmed and lower-cased, '' without one; only version 2 signs it. */
  contentType: string;
  proof: Proof | 'malformed' | null;
}

/** What the app signs; every field on its own line. Version 2 adds the Content-Type: under version 1 a proxy or a
 * copied proof could re-label the same body bytes (JSON as form data) without breaking the signature. A header value
 * with a line break never reaches here (Node refuses it). */
function proofMessage(r: Omit<SignedRequest, 'proof'>, p: Proof): string {
  const lines = [r.method, r.target, p.ts, p.nonce, p.body, r.tokenDigest];
  return p.v === 2
    ? ['BrickInventory-Request/2', ...lines, r.contentType].join('\n')
    : ['BrickInventory-Request/1', ...lines].join('\n');
}

/** `unbound`: the family has no request key (older apps), the request goes on unsigned. `key_missing`: it has
 * none, but REQUEST_PROOF_REQUIRED_FROM demands one and the window to deposit it has passed. */
export type ProofCheck = 'unbound' | 'key_missing' | 'valid' | 'missing' | 'invalid';

/** A family still inside its deposit window may go unsigned: the app needs its token to deposit the key. Past it,
 * a family that could have bound and did not is treated like a copied token once the operator's date applies. */
function unboundAllowed(k: DevicesContext, f: Family): boolean {
  const from = k.config.requestProofRequiredFrom;
  const now = k.clock.now();
  if (!from || now < from.getTime()) return true;
  return now - Date.parse(f.since) < KEY_DEADLINE_S * 1000;
}

/** Is [p] a fresh signature of [publicKey] over [r]? Time window and signature only; the caller keeps the nonce.
 * Shared with the guest sessions of shares (src/shares/guest.ts), which bind a device key without attestation. */
export function proofSignatureHolds(
  publicKey: string,
  r: Omit<SignedRequest, 'proof'>,
  p: Proof,
  nowS: number,
): boolean {
  if (Math.abs(nowS - p.ts) > PROOF_WINDOW_S) return false;
  const key = readKey(publicKey);
  try {
    return (
      !!key &&
      verify(
        'sha256',
        Buffer.from(proofMessage(r, p), 'utf8'),
        { key, dsaEncoding: 'der' },
        Buffer.from(p.sig, 'base64'),
      )
    );
  } catch {
    return false;
  }
}

export async function checkRequestProof(k: DevicesContext, f: Family, r: SignedRequest): Promise<ProofCheck> {
  const stored = await k.requestKeys.familyRequestKey(f);
  if (!stored) return unboundAllowed(k, f) ? 'unbound' : 'key_missing';
  if (r.proof === null) return 'missing';
  const p = r.proof;
  if (p === 'malformed' || !proofSignatureHolds(stored, r, p, k.clock.now() / 1000)) return 'invalid';
  // The nonce only after the signature: a forged proof must not burn the device's nonces.
  if (!(await k.requestKeys.takeProofNonce(f, p.nonce, 2 * PROOF_WINDOW_S))) return 'invalid';
  return 'valid';
}

/** Like the step key: attested, with a still-open nonce of this family, only right after the sign-in. */
export async function depositRequestKey(
  kx: DevicesContext,
  f: Family,
  chain: readonly string[],
): Promise<Registration> {
  const { key, challenge } = await attestedKey(kx, f, chain, false);
  const found = await kx.requestKeys.familyRequestKey(f);
  if (found) {
    if (found !== key) failDomain('conflict', 'device_key_exists');
    return 'same';
  }
  if (!(await kx.deviceKeys.takeNonce(f, challenge))) attestationRejected(f, 'challenge');
  if (await kx.requestKeys.createRequestKey(f, key, KEY_DEADLINE_S)) return 'new';
  if ((await kx.requestKeys.familyRequestKey(f)) !== key) failDomain('forbidden', 'device_key_deadline');
  return 'same';
}

/** The families of the account that carry a request key, as `Family.since`; for the device list. */
export async function boundFamilies(k: DevicesContext, uid: number): Promise<Set<string>> {
  return new Set(await k.requestKeys.boundFamilies(uid));
}

export async function cleanupProofNonces(k: DevicesContext): Promise<number> {
  return k.requestKeys.cleanupProofNonces();
}
