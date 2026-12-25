import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

/** Long enough for a hairpin through the router, short enough that the QR code does not wait noticeably. */
const PROBE_MS = 1500;

/** SPKI SHA-256 (Base64, like `fp`) of the certificate under [basis], only over a chain the public
 * roots or the internal CA vouch for: the app pins it. Null otherwise; the field is optional.
 * `dial` connects there instead of resolving the name, which still must match the certificate. */
export function leafFingerprint(
  basis: string | null,
  caPem: string | null = null,
  { timeoutMs = PROBE_MS, dial = null }: { timeoutMs?: number; dial?: { host: string; port: number } | null } = {},
): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(basis ?? '');
  } catch {
    return Promise.resolve(null);
  }
  if (url.protocol !== 'https:') return Promise.resolve(null);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise(done => {
    const socket = tls.connect({
      host: dial?.host ?? host,
      port: dial?.port ?? (Number(url.port) || 443),
      // SNI picks the certificate, as for the app; an IP address must not be sent as a name.
      ...(net.isIP(host) ? {} : { servername: host }),
      // Always the public name: for an IP address Node would otherwise compare with the dialled one.
      checkServerIdentity: (_dialled, cert) => tls.checkServerIdentity(host, cert),
      ca: caPem ? [...tls.rootCertificates, caPem] : [...tls.rootCertificates],
    });
    // A timer of its own: the socket timeout only counts once there is a connection, not during DNS.
    const timer = setTimeout(() => end(null), timeoutMs);
    function end(value: string | null) {
      clearTimeout(timer);
      socket.destroy();
      done(value);
    }
    socket.once('secureConnect', () => {
      const cert = socket.getPeerX509Certificate();
      if (!cert) return end(null);
      const spki = cert.publicKey.export({ type: 'spki', format: 'der' });
      end(crypto.createHash('sha256').update(spki).digest('base64'));
    });
    socket.once('error', () => end(null));
  });
}
