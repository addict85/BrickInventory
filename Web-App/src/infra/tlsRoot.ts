import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AppConfig } from './config';
import { processWide } from './processWide';
import { log } from './log';

export interface TlsState {
  /** The format of the QR code. */
  fp: string;
  /** For reading aloud. */
  fp_hex: string;
  /** SHA-256 of the whole certificate: devices show this value when installing. */
  cert_sha256: string;
  subject: string;
  valid_until: string;
  pem: string;
}

const Z = processWide('tlsState', () => ({ v: null as { path: string; mtimeMs: number; state: TlsState } | null }));

/** An SPKI SHA-256 as it is read aloud. @param hash the bytes, or their Base64 */
export const spkiHex = (hash: Buffer | string) =>
  (
    (typeof hash === 'string' ? Buffer.from(hash, 'base64') : hash).toString('hex').toUpperCase().match(/../g) ?? []
  ).join(':');

/** @internal only tests read it */
export function tlsStatusFrom(pem: string): TlsState {
  const cert = new crypto.X509Certificate(pem);
  const spki = cert.publicKey.export({ type: 'spki', format: 'der' });
  const raw = crypto.createHash('sha256').update(spki).digest();
  return {
    fp: raw.toString('base64'),
    fp_hex: spkiHex(raw),
    cert_sha256: cert.fingerprint256,
    subject: cert.subject,
    valid_until: new Date(cert.validTo).toISOString(),
    pem: cert.toString(),
  };
}

/** Re-read as soon as the file changes: the operator may put it there or renew it
 * later, a restart of the app should not be necessary. */
export async function tlsState(path: string | null): Promise<TlsState | null> {
  if (!path) return null;
  try {
    // State and content from the same opened file: if someone swaps it in between, the intermediate state would otherwise not match.
    const file = await fs.promises.open(path, 'r');
    try {
      const st = await file.stat();
      if (Z.v?.path === path && Z.v.mtimeMs === st.mtimeMs) return Z.v.state;
      const state = tlsStatusFrom(await file.readFile('utf8'));
      Z.v = { path, mtimeMs: st.mtimeMs, state };
      return state;
    } finally {
      await file.close();
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT')
      log.warn(`[tls] root certificate ${path} not readable:`, (e as Error)?.message || e);
    return null;
  }
}

export async function tlsInfo(config: Pick<AppConfig, 'caCertificate' | 'behindTls'>) {
  const state = await tlsState(config.caCertificate);
  return {
    https: config.behindTls,
    ...(state
      ? {
          fp: state.fp,
          fp_hex: state.fp_hex,
          cert_sha256: state.cert_sha256,
          subject: state.subject,
          valid_until: state.valid_until,
          download: '/ca.crt',
        }
      : { fp: null }),
  };
}
