/** The short comparison code of a QR pairing (shared/pairing-compare-code.json, CompareCode.kt in the app).
 * The app picks the nonce after it has read the key from the code, so a planted code cannot be ground to
 * match: whoever planted it committed to their key before the nonce existed (docs/SECURITY-DESIGN.md). */
import crypto from 'node:crypto';

/** @internal only tests read it */
export const COMPARE_NONCE = /^\d{6}$/;

/** Six digits from SHA-256 over the code's `fp` (Base64, as in the QR code) and the app's nonce. */
export function pairingCompareCode(fp: string, nonce: string): string {
  const digest = crypto.createHash('sha256').update(`brickinventory-compare:v1:${fp}:${nonce}`, 'utf8').digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}
