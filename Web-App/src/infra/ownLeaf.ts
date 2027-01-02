/** The key of this server's own certificate, as the app will see it. The TLS end is the operator's reverse proxy, so
 * the server asks it like a client: at its address inside the Docker network, or under the public name. */
import type { AppConfig } from './config';
import { leafFingerprint } from './tlsLeaf';
import { tlsState } from './tlsRoot';

type LeafConfig = Pick<AppConfig, 'appBaseUrl' | 'caCertificate' | 'tlsProofAddress'>;

async function asker(config: LeafConfig) {
  const ca = (await tlsState(config.caCertificate))?.pem ?? null;
  return (dial: LeafConfig['tlsProofAddress']) => leafFingerprint(config.appBaseUrl, ca, { dial });
}

/** What the server may vouch for. A named address is never checked against the public name: whoever controls that
 * name's DNS would answer there too, with a certificate a public CA gave them. A guessed one (the proxy's own) may
 * have a tunnel or CDN in front; if the name shows another key, the app sees that one, and a proof for ours would
 * read there as a machine in between that nobody can confirm. Then there is no proof, as before there was none. */
export async function provenLeaf(config: LeafConfig): Promise<string | null> {
  const address = config.tlsProofAddress;
  if (!address) return null;
  const ask = await asker(config);
  if (!address.guessed) return ask(address);
  const [inside, outside] = await Promise.all([ask(address), ask(null)]);
  return outside === null || outside === inside ? inside : null;
}

/** What a signed-in person may compare with (QR code, check code): the named address first, because many routers do
 * not lead the public name back inside; a guessed one only if the name does not answer. */
export async function shownLeaf(config: LeafConfig): Promise<string | null> {
  const address = config.tlsProofAddress;
  const ask = await asker(config);
  if (!address) return ask(null);
  if (!address.guessed) return (await ask(address)) ?? ask(null);
  const [inside, outside] = await Promise.all([ask(address), ask(null)]);
  return outside ?? inside;
}
