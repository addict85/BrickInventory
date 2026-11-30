import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

/** Long enough for a hairpin through the router, short enough that the QR code does not wait noticeably. */
const PROBE_MS = 1500;

/**
 * SHA-256 of the SubjectPublicKeyInfo (Base64, like `fp`) of the certificate the server shows under
 * [basis]. The app compares it on first contact; nothing is trusted here, hence no chain check.
 * Null when the address is not https or not reachable from inside: the field is optional.
 */
export function leafFingerprint(basis: string | null, timeoutMs = PROBE_MS): Promise<string | null> {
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
      host,
      port: Number(url.port) || 443,
      // SNI picks the certificate, as for the app; an IP address must not be sent as a name.
      ...(net.isIP(host) ? {} : { servername: host }),
      rejectUnauthorized: false,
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
