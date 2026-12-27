/** Request signing of the app (cf. RFC 9449, DPoP): a token family with a request key needs a signature of that
 * key on every bearer request, so a token copied off the device (backup, proxy log) opens nothing without the
 * keystore. The key lives in the TEE without a lock requirement: background work signs while the device is locked. */
import { randomBytes, timingSafeEqual, verify } from 'node:crypto';
import {
  attestationRejected,
  attestedKey,
  KEY_DEADLINE_S,
  readKey,
  refusalFrom,
  type Registration,
  unattestedKey,
} from './deviceChallenge';
import type { AttestationRefusal } from './attestation/refusal';
import type { Family } from './repository/deviceKeys';
import type { DevicesContext } from './context';
import { failDomain } from '../infra/errorTexts';
import { searchValue } from '../infra/secret';
import { log } from '../infra/log';
import { API_MIN_APP } from '../contract/version';

/** The first app API level whose every release signs version 2 (android-v2026.12.13.1 brought both). */
const PROOF_V2_FROM_API = 3;

/** Allowed clock skew in either direction; a nonce is kept until no proof with its time can apply any more. */
const PROOF_WINDOW_S = 120;

export interface Proof {
  /** 2 signs the Content-Type too, 3 also the server's origin; absent is version 1, which released apps still send. */
  v?: 2 | 3;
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
  /** proofOrigin() of this server; without one no version 3 holds. */
  origin?: string | null;
  /** X-App-Api of the request; null without the header. */
  appApi?: number | null;
  proof: Proof | 'malformed' | null;
}

/** Version 1 lets a proxy re-label the body; only apps below PROOF_V2_FROM_API still send it, and once API_MIN_APP
 * reaches that level nobody may. */
// compat: request-proof-v1
function versionAccepted(p: Proof, appApi: number | null | undefined): boolean {
  if (p.v === 2 || p.v === 3) return true;
  return API_MIN_APP < PROOF_V2_FROM_API && (appApi ?? 0) < PROOF_V2_FROM_API;
}

/** The address this server names itself by, as the app signs it under version 3 (scheme, host in lower case, port
 * unless it is the scheme's own). From APP_BASE_URL alone, never from the request: a proxy may change Host, and a
 * machine that passes a proof on would bring its own. Null without the setting. */
export function proofOrigin(k: { config: { appBaseUrl: string | null } }): string | null {
  return k.config.appBaseUrl ? new URL(k.config.appBaseUrl).origin : null;
}

/** What the app signs; every field on its own line. Version 2 adds the Content-Type: under version 1 a proxy or a
 * copied proof could re-label the same body bytes (JSON as form data) without breaking the signature. A header value
 * with a line break never reaches here (Node refuses it). Version 3 adds the server's origin, so a proof made for
 * one address does not hold at another. */
function proofMessage(r: Omit<SignedRequest, 'proof'>, p: Proof): string {
  const lines = [r.method, r.target, p.ts, p.nonce, p.body, r.tokenDigest];
  if (p.v === 3) return ['BrickInventory-Request/3', ...lines, r.contentType, r.origin].join('\n');
  return p.v === 2
    ? ['BrickInventory-Request/2', ...lines, r.contentType].join('\n')
    : ['BrickInventory-Request/1', ...lines].join('\n');
}

/** `unbound`: the family has no request key (older apps), the request goes on unsigned. `key_missing`: it has
 * none, but REQUEST_PROOF_REQUIRED_FROM demands one and the window to deposit it has passed. */
type ProofCheck = 'unbound' | 'key_missing' | 'valid' | 'missing' | 'invalid';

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
  if (p.v === 3 && !r.origin) return false;
  const key = readKey(publicKey);
  if (!key) return false;
  return equivalentTargets(r.target).some(target => {
    try {
      const message = Buffer.from(proofMessage({ ...r, target }, p), 'utf8');
      return verify('sha256', message, { key, dsaEncoding: 'der' }, Buffer.from(p.sig, 'base64'));
    } catch {
      return false;
    }
  });
}

/** Java's URLEncoder, as the app encodes query values: only A-Z a-z 0-9 . - * _ stay, a space becomes +. */
const javaEncoded = (v: string) =>
  encodeURIComponent(v)
    .replace(/[!'()~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');

/** The target as it arrived, then the same query re-encoded as the app writes it. A reverse proxy may decode or
 * re-encode a query (`%3A%2F%2F` of the image proxy's address) without changing what it names; every variant
 * decodes to the same request, and the nonce still applies once. */
function equivalentTargets(target: string): string[] {
  const at = target.indexOf('?');
  if (at < 0) return [target];
  const pathPart = target.slice(0, at);
  let decoded: [string, string][];
  try {
    decoded = target
      .slice(at + 1)
      .split('&')
      .map(pair => {
        const eq = pair.indexOf('=');
        const raw = eq < 0 ? [pair, ''] : [pair.slice(0, eq), pair.slice(eq + 1)];
        return raw.map(x => decodeURIComponent(x.replace(/\+/g, ' '))) as [string, string];
      });
  } catch {
    return [target];
  }
  const rebuilt = `${pathPart}?${decoded.map(([n, v]) => `${javaEncoded(n)}=${javaEncoded(v)}`).join('&')}`;
  return rebuilt === target ? [target] : [target, rebuilt];
}

export async function checkRequestProof(k: DevicesContext, f: Family, r: SignedRequest): Promise<ProofCheck> {
  const stored = await k.requestKeys.familyRequestKey(f);
  if (!stored) return unboundAllowed(k, f) ? 'unbound' : 'key_missing';
  if (r.proof === null) return 'missing';
  const p = r.proof;
  if (p === 'malformed' || !versionAccepted(p, r.appApi)) return 'invalid';
  if (!proofSignatureHolds(stored, { ...r, origin: proofOrigin(k) }, p, k.clock.now() / 1000)) return 'invalid';
  // The nonce only after the signature: a forged proof must not burn the device's nonces.
  if (!(await k.requestKeys.takeProofNonce(f, p.nonce, 2 * PROOF_WINDOW_S))) return 'invalid';
  return 'valid';
}

type RequestKey = { key: string; attested: true; challenge: string } | { key: string; attested: false };

/** The key of [chain]. One whose attestation can never hold on this device counts too where the operator allows it
 * (REQUEST_KEY_WITHOUT_ATTESTATION): it still ties the token to a key, but nobody vouches that the key cannot be
 * copied, so it is marked and never becomes a step-up key. */
async function requestKeyOf(k: DevicesContext, f: Family, chain: readonly string[]): Promise<RequestKey> {
  try {
    return { attested: true, ...(await attestedKey(k, f, chain, false)) };
  } catch (e) {
    const key =
      k.config.requestKeyWithoutAttestation && refusalFrom(e)?.permanent === true ? unattestedKey(chain) : null;
    if (!key) throw e;
    return { key, attested: false };
  }
}

/** Like the step key: with a still-open nonce of this family, only right after the sign-in. */
export async function depositRequestKey(
  kx: DevicesContext,
  f: Family,
  chain: readonly string[],
): Promise<{ registration: Registration; attested: boolean }> {
  const r = await requestKeyOf(kx, f, chain);
  const found = await kx.requestKeys.familyRequestKey(f);
  if (found) {
    if (found !== r.key) failDomain('conflict', 'device_key_exists');
    return { registration: 'same', attested: r.attested };
  }
  // Without an attestation there is no challenge to compare; the family's age alone limits the deposit.
  if (r.attested && !(await kx.deviceKeys.takeNonce(f, r.challenge))) attestationRejected(f, 'challenge');
  if (await kx.requestKeys.createRequestKey(f, r.key, r.attested, KEY_DEADLINE_S))
    return { registration: 'new', attested: r.attested };
  if ((await kx.requestKeys.familyRequestKey(f)) !== r.key) failDomain('forbidden', 'device_key_deadline');
  return { registration: 'same', attested: r.attested };
}

/** The attestation challenge of a key bound at sign-in: no family exists yet, so the server signs time and chance
 * instead of storing a nonce. Replaying one within its window only binds a key the replayer cannot sign with. */
export function bindNonce(k: DevicesContext): string {
  const body = Buffer.concat([Buffer.alloc(8), randomBytes(16)]);
  body.writeBigUInt64BE(BigInt(Math.floor(k.clock.now() / 1000)), 0);
  return Buffer.concat([body, bindTag(body)]).toString('base64url');
}

const bindTag = (body: Buffer) => Buffer.from(searchValue('bind-nonce', body.toString('hex')), 'hex').subarray(0, 16);

function bindNonceHolds(k: DevicesContext, nonce: string): boolean {
  const raw = Buffer.from(nonce, 'base64url');
  if (raw.length !== 40) return false;
  const body = raw.subarray(0, 24);
  const age = k.clock.now() / 1000 - Number(body.readBigUInt64BE(0));
  return age >= -PROOF_WINDOW_S && age <= KEY_DEADLINE_S && timingSafeEqual(raw.subarray(24), bindTag(body));
}

/** The request key sent along with the sign-in (POST /auth/login, /auth/passkey/login): bound in the same request
 * that created the family, so there is no window in which a copied token could deposit a key of its own. A chain
 * that does not hold leaves the family unbound; the app then deposits separately as older versions do. */
export async function bindAtSignIn(
  k: DevicesContext,
  tokenHash: string,
  chain: readonly string[],
): Promise<{ bound: boolean; attested?: boolean; refusal?: AttestationRefusal }> {
  const f = await k.deviceKeys.familyOfTokens(tokenHash);
  if (!f) return { bound: false };
  try {
    const r = await requestKeyOf(k, f, chain);
    if (r.attested && !bindNonceHolds(k, r.challenge)) attestationRejected(f, 'bind_nonce');
    if (!(await k.requestKeys.createRequestKey(f, r.key, r.attested, KEY_DEADLINE_S))) return { bound: false };
    return { bound: true, attested: r.attested };
  } catch (e) {
    log.info(`[device] request key at sign-in of account ${f.uid} not bound: ${(e as Error).message}`);
    const refusal = refusalFrom(e);
    return refusal ? { bound: false, refusal } : { bound: false };
  }
}

/** The families of the account that carry a request key, as `Family.since`, and whether it was attested; for the
 * device list. */
export async function boundFamilies(k: DevicesContext, uid: number): Promise<Map<string, boolean>> {
  return new Map(await k.requestKeys.boundFamilies(uid));
}

/** For the administration: how many living accesses the operator's day (or the production default) would end, and how
 * many are bound to a key nobody vouches for. */
export async function bindingOverview(
  k: DevicesContext,
): Promise<{ unbound_families: number; unattested_families: number; required_from: string | null }> {
  return {
    unbound_families: await k.requestKeys.unboundFamilies(),
    unattested_families: await k.requestKeys.unattestedFamilies(),
    required_from: k.config.requestProofRequiredFrom?.toISOString().slice(0, 10) ?? null,
  };
}

export async function cleanupProofNonces(k: DevicesContext): Promise<number> {
  return k.requestKeys.cleanupProofNonces();
}
