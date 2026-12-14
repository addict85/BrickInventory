/** RFC 6238 (TOTP, SHA-1, 6 digits, 30 s): the form every authenticator app
 * understands. No third-party package, with node:crypto. */
import { encrypt, decrypt, context, searchValue, searchValueOld } from '../infra/secret';
import crypto from 'node:crypto';
import type { DbInterface } from '../../db/database';
import * as repo from './repository/secondFactor';
import type { FactorsContext } from './context';
import { inSystemFrame } from '../infra/area';

const STEP_S = 30;
/** One step forward and back: phone and server clocks never run exactly alike. */
const WINDOW = 1;
const DIGITS = 6;
const CODES_COUNT = 10;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const secondFactorContext = (uid: number) => context('zweiter_faktor.geheimnis', uid);

export function base32(buf: Buffer): string {
  let bits = 0,
    value = 0,
    from = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      from += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) from += BASE32[(value << (5 - bits)) & 31];
  return from;
}

export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0,
    value = 0;
  const from: number[] = [];
  for (const row of clean) {
    value = (value << 5) | BASE32.indexOf(row);
    bits += 5;
    if (bits >= 8) {
      from.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(from);
}

export function hotp(key: Buffer, counter: number, digits = DIGITS): string {
  const row = Buffer.alloc(8);
  row.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(row).digest();
  const o = (h[h.length - 1] ?? 0) & 15;
  const number = (h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits;
  return String(number).padStart(digits, '0');
}

export function timeStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / STEP_S);
}

/** Constant-time comparison. */
export function matchingStep(secret: string, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = fromBase32(secret);
  const now = timeStep(nowMs);
  let hits: number | null = null;
  for (let s = now - WINDOW; s <= now + WINDOW; s++) {
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(code)) && hits === null) hits = s;
  }
  return hits;
}

/** Some authenticator apps (FreeOTP for one) show `image` as the entry's logo; they load it
 * themselves, so only with a public base URL. Authy only picks logos from its own collection. */
export function otpauthAddress(secret: string, account: string, base: string | null): string {
  const issuer = 'BrickInventory';
  return (
    `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}` +
    `?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}` +
    (base ? `&image=${encodeURIComponent(`${base}/assets/logo-256.png`)}` : '')
  );
}

/** The link for the account, with this service set's base URL. */
export function otpauthFor(k: FactorsContext, secret: string, account: string): string {
  return otpauthAddress(secret, account, k.config.appBaseUrl);
}

function normalizeCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, '');
}
/** HMAC with its own sub-key and bound to the account: a leak of the table alone can't be brute-forced. */
const hashCode = (uid: number, code: string) => searchValue('zweiter-faktor-code', `${uid}:${normalizeCode(code)}`);

/** 16 characters base32 = 80 bits, in groups of four for copying by hand. */
function newRecoveryCodes(): string[] {
  return Array.from({ length: CODES_COUNT }, () =>
    base32(crypto.randomBytes(10)).toLowerCase().match(/.{4}/g)!.join('-'),
  );
}

async function regenerateCodes(tx: DbInterface, uid: number): Promise<string[]> {
  const codes = newRecoveryCodes();
  await repo.replaceCodes(
    tx,
    uid,
    codes.map(c => hashCode(uid, c)),
  );
  return codes;
}

export function isActive(k: FactorsContext, uid: number): Promise<boolean> {
  return k.secondFactor.isActive(uid);
}

/** `old_codes_until` stays null: codes of the old kind are gone (0148), the app's type still requires the field. */
export async function status(
  k: FactorsContext,
  uid: number,
): Promise<{ active: boolean; codes_left: number; old_codes_until: null }> {
  const r = await k.secondFactor.factorStatus(uid);
  return { active: r.active, codes_left: r.remaining, old_codes_until: null };
}

/** Not yet active. @returns null if the factor is already active */
export async function beginSetup(k: FactorsContext, uid: number): Promise<string | null> {
  const secret = base32(crypto.randomBytes(20));
  return (await k.secondFactor.createSecret(uid, encrypt(secret, secondFactorContext(uid)))) ? secret : null;
}

export async function confirmSetup(k: FactorsContext, uid: number, code: string): Promise<string[] | null> {
  return k.transact(async t => {
    const row = await repo.lockUnconfirmedSecret(t.db, uid);
    if (!row) return null;
    const step = matchingStep(
      decrypt(row.secret, secondFactorContext(uid)) ?? '',
      String(code ?? '').trim(),
      t.clock.now(),
    );
    if (step === null) return null;
    await repo.activate(t.db, uid, step);
    return regenerateCodes(t.db, uid);
  });
}

/** One-time code and recovery code each count exactly once.
 * @param withOneTimeCode false (daily limit): a six-digit code isn't checked; guessing reveals nothing. */
export async function checkCode(
  k: FactorsContext,
  uid: number,
  code: string | number | null | undefined,
  withOneTimeCode = true,
): Promise<'totp' | 'wiederherstellung' | null> {
  const input = String(code ?? '').trim();
  if (!input) return null;
  if (/^\d{6}$/.test(input)) {
    if (!withOneTimeCode) return null;
    const row = await k.secondFactor.activeSecret(uid);
    const step = row ? matchingStep(decrypt(row.secret, secondFactorContext(uid)) ?? '', input, k.clock.now()) : null;
    if (step === null) return null;
    return (await k.secondFactor.consumeStep(uid, step)) ? 'totp' : null;
  }
  // Codes from before a key change: their plaintext isn't stored, rehashing isn't possible.
  const beforeSwitch = searchValueOld('zweiter-faktor-code', `${uid}:${normalizeCode(input)}`);
  const consumed =
    (await k.secondFactor.consumeCode(uid, hashCode(uid, input))) ||
    (!!beforeSwitch && (await k.secondFactor.consumeCode(uid, beforeSwitch)));
  return consumed ? 'wiederherstellung' : null;
}

export function disable(k: FactorsContext, uid: number): Promise<void> {
  return inSystemFrame(k.db, 'zugangsdaten', () => k.transact(t => t.secondFactor.remove(uid)));
}

export async function renewCodes(k: FactorsContext, uid: number): Promise<string[]> {
  return k.transact(t => regenerateCodes(t.db, uid));
}

/** For the admin's account list: accounts live with the account area, their factor here. */
export function activeAmong(k: FactorsContext, ids: number[]): Promise<Set<number>> {
  return k.secondFactor.withActiveFactor(ids);
}
