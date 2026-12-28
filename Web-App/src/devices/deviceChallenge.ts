/** Only a keystore key that signs after unlock or strong biometrics opens an app token's sensitive steps;
 * its attestation proves that. */
import { createPublicKey, randomBytes, verify, X509Certificate, type KeyObject } from 'node:crypto';
import type { Family } from './repository/deviceKeys';
import type { ACTIONS } from '../contract/device';
import { GOOGLE_ROOTS } from './attestation/googleRoots';
import { checkChain } from './attestation/keyAttestation';
import { type AttestationRefusal, refusalOf } from './attestation/refusal';
import { applicableList, REVOCATION_STATE } from './attestation/revocationList';
import type { DevicesContext } from './context';
import { processWide } from '../infra/processWide';
import { DomainError, failDomain } from '../infra/errorTexts';
import { log } from '../infra/log';

export type { Family };

export type StepAction = (typeof ACTIONS)[number];

/** Only right after logging in: whoever came later with a stolen token
 * could otherwise register their own key. */
export const KEY_DEADLINE_S = 10 * 60;
const CHALLENGE_DEADLINE_S = 2 * 60;
const CHALLENGES_OPEN = 5;
const NONCES_OPEN = 3;
/** Admin stays open in the app until it goes to the background;
 * the window therefore slides along, but ends after APPROVAL_AT_MOST_S at the latest. */
export const APPROVAL_IDLE_S = 5 * 60;
export const APPROVAL_AT_MOST_S = 30 * 60;

/** What the app signs. The action is part of it so that a challenge is never good for another one. */
export const message = (action: StepAction, challenge: string) => `BrickInventory-Schritt/1\n${action}\n${challenge}`;

export function familyFrom(
  apiUser: { user_id: number; created_at?: string | Date | undefined } | undefined,
): Family | null {
  const since = apiUser?.created_at;
  if (!apiUser || since === undefined || since === null) return null;
  const d = new Date(since);
  return Number.isNaN(d.getTime()) ? null : { uid: apiUser.user_id, since: d.toISOString() };
}

/** Only EC P-256 as SPKI (Base64), just as the keystore's PublicKey.getEncoded() delivers it. */
export function readKey(b64: string): KeyObject | null {
  try {
    const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : null;
  } catch {
    return null;
  }
}

/** What the app uses as the attestation challenge; valid until the end of KEY_DEADLINE_S.
 * A family from QR pairing only gets the nonce of its pickup. */
export async function newNonce(k: DevicesContext, f: Family, fromQr = false): Promise<string | null> {
  if (!fromQr) {
    const qr = await k.deviceKeys.familyQrNonce(f);
    if (qr) return qr.nonce;
  }
  const nonce = randomBytes(32).toString('base64url');
  const ok = await k.deviceKeys.createNonce(f, nonce, {
    deadlineS: KEY_DEADLINE_S,
    open: NONCES_OPEN,
    fromQr,
  });
  return ok ? nonce : null;
}

/** After the QR pickup: the nonce only applies to the new token's family; without a family, none. */
export async function nonceForQrToken(k: DevicesContext, tokenHash: string): Promise<string | null> {
  const f = await k.deviceKeys.familyOfTokens(tokenHash);
  return f ? newNonce(k, f, true) : null;
}

/** Read once per PEM; the key '' stands for the Google roots. */
function roots(pem: string): X509Certificate[] {
  const rootCache = processWide('attestationRoots', () => new Map<string, X509Certificate[]>());
  let list = rootCache.get(pem);
  if (!list) {
    const parts = pem
      ? (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [])
      : GOOGLE_ROOTS;
    list = parts.map(p => new X509Certificate(p));
    rootCache.set(pem, list);
  }
  return list;
}

export type Registration = 'new' | 'same';

/** The exact reason belongs in the log, where the operator can act on it (fingerprint); the app gets a coarser one
 * and whether trying again can help. */
class AttestationRejected extends DomainError {
  constructor(readonly attestation: AttestationRefusal) {
    super('invalid', 'device_key_attestation', undefined, { attestation });
  }
}

export function attestationRejected(f: Family, reason: string): never {
  log.warn(`[device] attestation of account ${f.uid} rejected: ${reason}`);
  throw new AttestationRejected(refusalOf(reason));
}

/** Why no key was bound, if the attestation was the reason. */
export const refusalFrom = (e: unknown): AttestationRefusal | null =>
  e instanceof AttestationRejected ? e.attestation : null;

/** The leaf's key in its canonical form, with nobody vouching for where it lives. Only P-256, as every key here. */
export function unattestedKey(chain: readonly string[]): string | null {
  try {
    const leaf = new X509Certificate(Buffer.from(chain[0] ?? '', 'base64'));
    const key = (leaf.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
    return readKey(key) ? key : null;
  } catch {
    return null;
  }
}

/** The chain checked against the roots and the revocation list; the key canonical as SPKI (Base64). */
export async function attestedKey(
  k: DevicesContext,
  f: Family,
  chain: readonly string[],
  lockRequired: boolean,
): Promise<{ key: string; challenge: string }> {
  const config = k.config;
  const revoked = applicableList(
    await k.jobState.readState(REVOCATION_STATE),
    config.attestationRevocationDays,
    k.clock.date(),
  );
  if (!revoked) attestationRejected(f, 'revocation_list_missing');
  const p = checkChain(chain, {
    roots: roots(config.attestationRoots ?? ''),
    pkg: config.androidPackage,
    digests: config.androidCertificates,
    revoked,
    patchAtLeast: config.attestationPatchAtLeast,
    lockRequired,
    now: k.clock.date(),
  });
  if (!p.ok) attestationRejected(f, p.reason);
  const canonical = (p.public_key.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
  if (!readKey(canonical)) failDomain('invalid', 'device_key_invalid');
  return { key: canonical, challenge: p.challenge.toString('base64url') };
}

/** The chain must pass the check and carry a still-open nonce of this family. */
export async function depositKey(k: DevicesContext, f: Family, chain: readonly string[]): Promise<Registration> {
  const { key: canonical, challenge } = await attestedKey(k, f, chain, true);
  const found = await k.deviceKeys.familyKeyEntry(f);
  if (found?.attested) {
    if (found.public_key !== canonical) failDomain('conflict', 'device_key_exists');
    return 'same';
  }
  if (!(await k.deviceKeys.takeNonce(f, challenge))) attestationRejected(f, 'challenge');
  if (await k.deviceKeys.createKey(f, canonical, KEY_DEADLINE_S)) return 'new';
  if ((await k.deviceKeys.familyKeyEntry(f))?.public_key !== canonical) failDomain('forbidden', 'device_key_deadline');
  return 'same';
}

export type Challenge = { challenge: string; message: string; valid_until: Date };

export async function newChallenge(k: DevicesContext, f: Family, action: StepAction): Promise<Challenge> {
  if (!(await k.deviceKeys.familyKey(f, k.config.deviceKeyLegacyUntil))) failDomain('forbidden', 'device_key_missing');
  const challenge = randomBytes(32).toString('base64url');
  const validUntil = await k.deviceKeys.createChallenge(f, challenge, action, CHALLENGE_DEADLINE_S, CHALLENGES_OPEN);
  return { challenge, message: message(action, challenge), valid_until: validUntil };
}

/** What newChallenge() hands out. Other text cannot be a challenge, and a NUL in it would reach PostgreSQL as a
 * failed statement: an answer 500 and an alarm for a mere wrong guess. */
const CHALLENGE_FORM = /^[\w-]{43}$/;

/** The challenge is consumed afterwards, even with a wrong signature: guessing costs a new one per attempt. */
export async function resolveOne(
  k: DevicesContext,
  f: Family,
  challenge: string,
  signatureB64: string,
): Promise<{ action: StepAction; validUntil: Date } | null> {
  if (!CHALLENGE_FORM.test(challenge)) return null;
  const action = (await k.deviceKeys.takeChallenge(f, challenge)) as StepAction | null;
  if (!action) return null;
  const key = readKey((await k.deviceKeys.familyKey(f, k.config.deviceKeyLegacyUntil)) ?? '');
  let fits = false;
  try {
    fits =
      !!key &&
      verify(
        'sha256',
        Buffer.from(message(action, challenge), 'utf8'),
        { key: key, dsaEncoding: 'der' },
        Buffer.from(signatureB64, 'base64'),
      );
  } catch {
    fits = false;
  }
  if (!fits) return null;
  return {
    action,
    validUntil: await k.deviceKeys.openApproval(f, action, APPROVAL_IDLE_S, APPROVAL_AT_MOST_S),
  };
}

export type Check = 'approved' | 'no_key' | 'approval_needed';

export async function checkApproval(k: DevicesContext, f: Family, action: StepAction): Promise<Check> {
  if (await k.deviceKeys.useApproval(f, action, APPROVAL_IDLE_S)) return 'approved';
  if (await k.deviceKeys.familyKey(f, k.config.deviceKeyLegacyUntil)) return 'approval_needed';
  return 'no_key';
}

/** A fresh step-up proof stands in for the missing device key: it opens the same window as a signed challenge. */
export async function openProvenApproval(k: DevicesContext, f: Family, action: StepAction): Promise<Date> {
  return k.deviceKeys.openApproval(f, action, APPROVAL_IDLE_S, APPROVAL_AT_MOST_S);
}
