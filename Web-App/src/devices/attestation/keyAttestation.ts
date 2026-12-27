/** The attestation chain proves the key lives in TEE or StrongBox, signs only after unlock and is our
 * app's; without it a stolen token could register a software key. */
import { X509Certificate, type KeyObject } from 'node:crypto';
import { DerError, expect, children, readWhole, type Tlv, UNIVERSAL, readNumber } from './der';

/** 1.3.6.1.4.1.11129.2.1.17 as DER content. */
const OID_ATTESTATION = Buffer.from('2b06010401d679020111', 'hex');
const AT_MOST_LINKS = 8;

/** Tags of the AuthorizationList (KeyMint, hardware/interfaces/security/keymint). */
const TAG = {
  purpose: 1,
  algorithm: 2,
  curve: 10,
  withoutLogin: 503,
  loginKind: 504,
  loginDeadline: 505,
  onlyUnlocked: 509,
  origin: 702,
  rootOfTrust: 704,
  patchLevel: 706,
  appId: 709,
} as const;
const PURPOSE_SIGN = 2;
const ALGORITHM_EC = 3;
const CURVE_P256 = 1;
const ORIGIN_CREATED = 0;
/** PASSWORD | FINGERPRINT: the device lock or strong biometrics. */
const LOGIN_KINDS = 0b11;
const BOOT_VERIFIED = 0;

type Confidence = 'software' | 'tee' | 'strongbox';
const SECURITY: readonly Confidence[] = ['software', 'tee', 'strongbox'];

interface Description {
  version: number;
  confidence: Confidence;
  keymintSecurity: Confidence;
  challenge: Buffer;
  software: Map<number, Tlv>;
  hardware: Map<number, Tlv>;
}

function list(t: Tlv): Map<number, Tlv> {
  const m = new Map<number, Tlv>();
  for (const k of children(expect(t, UNIVERSAL.SEQUENCE))) {
    if (k.tagClass !== 2 || !k.constructed) throw new DerError('AuthorizationList: entry without a context tag');
    if (m.has(k.number)) throw new DerError(`AuthorizationList: Tag ${k.number} doppelt`);
    const inner = children(k);
    if (inner.length !== 1) throw new DerError('AuthorizationList: entry without exactly one value');
    m.set(k.number, inner[0] as Tlv);
  }
  return m;
}

function confidence(t: Tlv | undefined): Confidence {
  const s = SECURITY[readNumber(expect(t, UNIVERSAL.ENUMERATED))];
  if (!s) throw new DerError('KeyDescription: unknown security level');
  return s;
}

/** The KeyDescription from the extension's content (without the enclosing OCTET STRING).
 * @internal only tests read it */
export function readDescription(encoded: Buffer): Description {
  const f = children(expect(readWhole(encoded), UNIVERSAL.SEQUENCE));
  if (f.length < 8) throw new DerError('KeyDescription: too few fields');
  return {
    version: readNumber(expect(f[0], UNIVERSAL.INTEGER)),
    confidence: confidence(f[1]),
    keymintSecurity: confidence(f[3]),
    challenge: expect(f[4], UNIVERSAL.OCTET_STRING).content,
    software: list(f[6] as Tlv),
    hardware: list(f[7] as Tlv),
  };
}

/** The content of the attestation extension, null without it. */
function attestationExtension(certDer: Buffer): Buffer | null {
  const [tbs] = children(expect(readWhole(certDer), UNIVERSAL.SEQUENCE));
  const ext = children(expect(tbs, UNIVERSAL.SEQUENCE)).find(k => k.tagClass === 2 && k.number === 3);
  if (!ext) return null;
  let hits: Buffer | null = null;
  for (const e of children(expect(children(ext)[0], UNIVERSAL.SEQUENCE))) {
    const parts = children(expect(e, UNIVERSAL.SEQUENCE));
    if (!expect(parts[0], UNIVERSAL.OID).content.equals(OID_ATTESTATION)) continue;
    if (hits) throw new DerError('Attestation-Erweiterung doppelt');
    hits = expect(parts[parts.length - 1], UNIVERSAL.OCTET_STRING).content;
  }
  return hits;
}

/** Package names and SHA-256 of the signing certificates (hex, upper case) from attestationApplicationId.
 * @internal only tests read it */
export function readAppId(t: Tlv): { packages: string[]; digests: string[] } {
  const [packages, digests] = children(
    expect(readWhole(expect(t, UNIVERSAL.OCTET_STRING).content), UNIVERSAL.SEQUENCE),
  );
  return {
    packages: children(expect(packages, UNIVERSAL.SET)).map(p =>
      expect(children(expect(p, UNIVERSAL.SEQUENCE))[0], UNIVERSAL.OCTET_STRING).content.toString('utf8'),
    ),
    digests: children(expect(digests, UNIVERSAL.SET)).map(d =>
      expect(d, UNIVERSAL.OCTET_STRING).content.toString('hex').toUpperCase(),
    ),
  };
}

export interface Expectation {
  roots: readonly X509Certificate[];
  pkg: string;
  /** SHA-256 of the signing certificates, hex upper case; empty accepts no app. */
  digests: readonly string[];
  /** Serial numbers from Google's revocation list (serialNumber()); mandatory so that no caller forgets them. */
  revoked: ReadonlySet<string>;
  patchAtLeast?: number | null;
  /** `false` only for the request key: background work signs while the device is locked. */
  lockRequired?: boolean;
  now: Date;
}

/** That is how Google's list writes them: hex lower case, without leading zeros.
 * @internal only tests read it */
export function serialNumber(c: X509Certificate): string {
  return c.serialNumber.toLowerCase().replace(/^0+(?=.)/, '');
}

/** Locked bootloader with Google's or the manufacturer's key: otherwise
 * a KeyMint could be slipped in that confirms any lock. */
function checkBoot(t: Tlv | undefined): string | null {
  if (!t) return 'no_root_of_trust';
  const f = children(expect(t, UNIVERSAL.SEQUENCE));
  const locked = expect(f[1], UNIVERSAL.BOOLEAN).content;
  if (locked.length !== 1) throw new DerError('RootOfTrust: deviceLocked is not a BOOLEAN');
  if (!locked[0]) return 'bootloader_unlocked';
  if (readNumber(expect(f[2], UNIVERSAL.ENUMERATED)) !== BOOT_VERIFIED) return 'boot_unverified';
  return null;
}

export type Check =
  { ok: true; public_key: KeyObject; challenge: Buffer; confidence: Confidence } | { ok: false; reason: string };

const spki = (c: X509Certificate) => c.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;

function checkLink(chain: X509Certificate[], raw: Buffer[], i: number, now: Date): string | null {
  const c = chain[i] as X509Certificate;
  // Issuers only with the CA bit (ca also checks keyCertSign) and without KeyDescription: otherwise
  // an ordinary keystore key would sign a leaf with an invented description.
  if (i > 0 && (!c.ca || attestationExtension(raw[i] as Buffer))) return `link_${i}_no_issuer`;
  // The leaf carries the validity the keystore inserts, not a real one.
  if (i > 0 && (new Date(c.validFrom) > now || new Date(c.validTo) < now)) return `link_${i}_expired`;
  const issuer = chain[i + 1];
  if (issuer && (c.issuer !== issuer.subject || !c.verify(issuer.publicKey))) return `link_${i}_signature`;
  return null;
}

function checkLinks(chain: X509Certificate[], raw: Buffer[], e: Expectation): string | null {
  const { now } = e;
  for (let i = 0; i < chain.length; i++) {
    const broken = checkLink(chain, raw, i, now);
    if (broken) return broken;
  }
  const last = chain[chain.length - 1] as X509Certificate;
  const anchor =
    e.roots.find(w => spki(w).equals(spki(last))) ??
    e.roots.find(w => last.issuer === w.subject && last.verify(w.publicKey));
  if (!anchor) return 'unknown_root';
  if (new Date(anchor.validFrom) > now || new Date(anchor.validTo) < now) return 'root_expired';
  return null;
}

/** The key itself: EC P-256, for signing, created in the device and not imported. */
function checkKey(hw: Description['hardware'], tagValue: (tag: number) => number | null): string | null {
  if (tagValue(TAG.algorithm) !== ALGORITHM_EC || tagValue(TAG.curve) !== CURVE_P256) return 'not_ec_p256';
  const purposes = hw.get(TAG.purpose);
  if (!purposes || !children(expect(purposes, UNIVERSAL.SET)).some(t => readNumber(t) === PURPOSE_SIGN))
    return 'not_signing';
  if (tagValue(TAG.origin) !== ORIGIN_CREATED) return 'imported';
  return null;
}

/** The app that holds the key: exactly our package, signed with one of our certificates. */
function checkApp(b: Description, e: Expectation): string | null {
  const app = b.software.get(TAG.appId) ?? b.hardware.get(TAG.appId);
  if (!app) return 'no_app';
  const { packages, digests } = readAppId(app);
  if (packages.length !== 1 || packages[0] !== e.pkg) return 'foreign_package';
  if (!digests.length || !digests.some(d => e.digests.includes(d))) return 'foreign_signature';
  return null;
}

function checkDescription(b: Description, e: Expectation): string | null {
  if (b.confidence === 'software' || b.keymintSecurity === 'software') return 'software_only';
  const hw = b.hardware;
  const tagValue = (tag: number) => {
    const t = hw.get(tag);
    return t ? readNumber(t) : null;
  };
  const key = checkKey(hw, tagValue);
  if (key) return key;
  const boot = checkBoot(hw.get(TAG.rootOfTrust));
  if (boot) return boot;
  if (e.patchAtLeast && (tagValue(TAG.patchLevel) ?? 0) < e.patchAtLeast) return 'patch_level_old';
  if (e.lockRequired !== false) {
    // The app requires unlock on every use (timeout 0, see DevicesKey.kt).
    if (hw.has(TAG.withoutLogin) || !((tagValue(TAG.loginKind) ?? 0) & LOGIN_KINDS)) return 'no_screen_lock';
    if ((tagValue(TAG.loginDeadline) ?? 0) !== 0) return 'lock_with_timeout';
  }
  return checkApp(b, e);
}

/** The whole check without the nonce: the caller compares that with its database. */
export function checkChain(chainB64: readonly string[], e: Expectation): Check {
  if (!chainB64.length || chainB64.length > AT_MOST_LINKS) return { ok: false, reason: 'chain_length' };
  try {
    const raw = chainB64.map(s => Buffer.from(s, 'base64'));
    const chain = raw.map(d => new X509Certificate(d));
    // The keystore's answer when it cannot attest: the key's own self-signed certificate, which no root would explain.
    if (chain.length === 1 && !attestationExtension(raw[0] as Buffer)) return { ok: false, reason: 'no_attestation' };
    const error = checkLinks(chain, raw, e);
    if (error) return { ok: false, reason: error };
    if (chain.some(c => e.revoked.has(serialNumber(c)))) return { ok: false, reason: 'revoked' };
    const ext = attestationExtension(raw[0] as Buffer);
    if (!ext) return { ok: false, reason: 'no_attestation' };
    const b = readDescription(ext);
    const reason = checkDescription(b, e);
    if (reason) return { ok: false, reason };
    return {
      ok: true,
      public_key: (chain[0] as X509Certificate).publicKey,
      challenge: b.challenge,
      confidence: b.confidence,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof DerError ? 'der_error' : 'chain_unreadable' };
  }
}
