/** QR login in three steps: the web session creates the code, the app logs in with it and shows a confirmation code,
 * the web session types it in. Only then does the app pick up its token: a photographed QR code alone opens no account,
 * and the owner sees every device before it gets access. */
import crypto from 'node:crypto';
import { createToken, tokenDigest, ipArea } from './deviceToken';
import { tokenLabel } from './tokenRequest';
import { failDomain } from '../../infra/errorTexts';
import type { AccountContext } from '../context';

export const QR_TTL_MS = 5 * 60 * 1000;
const QR_FAILED_ATTEMPTS = 3;

/** Across all accounts: every open pairing is a target for the public /qr-login.
 * @internal only tests read it */
export const OPEN_PAIRINGS_AT_MOST = 500;

export async function create(
  k: AccountContext,
  uid: number,
  days: number | null,
): Promise<{ token: string; pairing: number }> {
  await k.qrPairing.cleanUpQrPairings();
  const nonce = crypto.randomBytes(32).toString('base64url');
  const until = new Date(k.clock.now() + QR_TTL_MS);
  const pairing = await k.qrPairing.createQrPairing(tokenDigest(nonce), uid, until, days, OPEN_PAIRINGS_AT_MOST);
  if (pairing === null) failDomain('unavailable', 'server_busy');
  return { token: `bim:${nonce}`, pairing };
}

export async function reportDevice(
  k: AccountContext,
  token: string | null | undefined,
  device: string | null | undefined,
  ip: string | null | undefined,
): Promise<{ pickup: string; code: string; uid: number } | null> {
  if (typeof token !== 'string' || !token.startsWith('bim:')) return null;
  const pickup = crypto.randomBytes(32).toString('base64url');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const row = await k.qrPairing.report(tokenDigest(token.slice(4)), {
    pickup: tokenDigest(pickup),
    codeHash: tokenDigest(code),
    device: tokenLabel(device, 'Android App'),
    ipArea: ipArea(ip),
    deadlineS: QR_TTL_MS / 1000,
  });
  return row ? { pickup, code, uid: row.user_id } : null;
}

export type Pickup =
  | { state: 'waiting' }
  | { state: 'ready'; uid: number }
  | { state: 'done'; token: string; uid: number; keyNonce: string | null };

const pairingByPickup = (k: AccountContext, pickup: string | null | undefined) =>
  typeof pickup === 'string' && pickup ? k.qrPairing.byPickup(tokenDigest(pickup)) : Promise.resolve(undefined);

/** With `preview` only the account: the app shows it and picks up the token only after the yes.
 * The nonce for the device key is created with the token and only applies to its family. */
export async function fetchQrToken(
  k: AccountContext,
  pickup: string | null | undefined,
  ip: string | null | undefined,
  may: (uid: number) => Promise<boolean>,
  preview = false,
): Promise<Pickup> {
  const row = await pairingByPickup(k, pickup);
  if (row?.state === 'waiting') return { state: 'waiting' };
  if (row?.state === 'rejected') failDomain('forbidden', 'qr_rejected');
  if (row?.state !== 'confirmed' || !(await may(row.user_id))) failDomain('not_signed_in', 'token_invalid');
  if (preview) return { state: 'ready', uid: row.user_id };
  if (!(await k.qrPairing.markPickedUp(row.id))) failDomain('not_signed_in', 'token_invalid');
  const token = await createToken(k, row.user_id, row.device ?? 'qr-login', true, row.token_days ?? null, {
    scope: 'app',
    ip,
  });
  const keyNonce = await k.devices.nonceForQrToken(tokenDigest(token));
  return { state: 'done', token, uid: row.user_id, keyNonce };
}

/** The app's no after the preview: the pairing is rejected afterwards, a token is never created. */
export async function discardPickup(k: AccountContext, pickup: string | null | undefined): Promise<boolean> {
  const row = await pairingByPickup(k, pickup);
  if (row?.state !== 'confirmed' && row?.state !== 'waiting') return false;
  await k.qrPairing.markRejected(row.id);
  return true;
}

export async function pairingState(k: AccountContext, pairing: number, uid: number) {
  const row = await k.qrPairing.qrPairingOfAccount(pairing, uid);
  return row ? { state: row.state, device: row.device, ip_range: row.ip_range } : null;
}

function codeFits(saved: string | null, input: string | number | null | undefined): boolean {
  const digits = String(input ?? '').replace(/\s+/g, '');
  if (!saved || !/^\d{6}$/.test(digits)) return false;
  return crypto.timingSafeEqual(Buffer.from(tokenDigest(digits)), Buffer.from(saved));
}

/** After QR_FAILED_ATTEMPTS wrong codes the pairing is rejected: six digits hold up long enough for that. Every try
 * takes its number before the code is compared, so guesses sent side by side do not get past the limit. */
export async function confirmPairing(
  k: AccountContext,
  pairing: number,
  uid: number,
  code: string | number | null | undefined,
): Promise<void> {
  const row = await k.qrPairing.qrPairingOfAccount(pairing, uid);
  if (!row) failDomain('not_found', 'not_found');
  if (row.state !== 'waiting') failDomain('conflict', 'qr_not_pending');
  const attempt = await k.qrPairing.countQrAttempt(row.id);
  if (attempt > QR_FAILED_ATTEMPTS || !codeFits(row.code_hash, code)) {
    if (attempt < QR_FAILED_ATTEMPTS) failDomain('invalid', 'qr_code_wrong');
    await k.qrPairing.markRejected(row.id);
    failDomain('forbidden', 'qr_rejected');
  }
  if (!(await k.qrPairing.markConfirmed(row.id))) failDomain('conflict', 'qr_not_pending');
}

export async function rejectPairing(k: AccountContext, pairing: number, uid: number): Promise<boolean> {
  const row = await k.qrPairing.qrPairingOfAccount(pairing, uid);
  if (row) await k.qrPairing.markRejected(row.id);
  return !!row;
}
