/** The server proves itself to a signed-in app that lost or cannot match its pin (docs/SECURITY-DESIGN.md, “The
 * server proves itself”): HMAC-SHA256 under the token hash both sides know, over the app's nonce, this server's own
 * address and the key of its own certificate. Address and key are never taken from the request, or a machine in
 * between could have its own signed; an app that uses another address simply does not accept the proof. */
import { provenLeaf } from '../../infra/ownLeaf';
import { log } from '../../infra/log';
import { failDomain } from '../../infra/errorTexts';
import { processWide } from '../../infra/processWide';
import { searchValue } from '../../infra/secret';
import type { AccountContext } from '../context';

const probe = processWide('serverProofProbe', () => ({
  running: null as Promise<string | null> | null,
  reported: false,
}));

/** Requests at the same time share one probe; nothing is kept, so a changed certificate counts at once. */
function ownLeaf(k: AccountContext): Promise<string | null> {
  probe.running ??= provenLeaf(k.config).finally(() => {
    probe.running = null;
  });
  return probe.running;
}

/** The certificate first: without it every id gets the same refusal. */
export async function serverProof(k: AccountContext, id: string, nonce: string) {
  const spki = await ownLeaf(k);
  const basis = k.config.appBaseUrl;
  if (!spki && !k.config.tlsProofOff && !probe.reported) {
    probe.reported = true;
    log.warn(
      '[tls] an app asked for the proof behind a new certificate, and there is none: every device now asks its user. ' +
        'Set TLS_PROOF_ADDRESS to the address where TLS ends, or off (UPGRADE.md#server-nachweis)',
    );
  }
  if (!spki || !basis) failDomain('unavailable', 'server_proof_unavailable');
  const url = new URL(basis);
  const proof = await k.accesses.serverProof({
    id,
    decoy: searchValue('server-proof-decoy', id),
    nonce,
    host: url.hostname.replace(/^\[|\]$/g, '').toLowerCase(),
    port: Number(url.port) || 443,
    spki,
  });
  return { spki, proof };
}
