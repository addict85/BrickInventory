/** Public: Google fetches it before Android gives the app the domain's passkeys. */
import express from 'express';
import { assetlinks } from '../src/factors';
import type { AppConfig } from '../src/infra/config';

export function buildWellKnownRouter(
  config: Pick<AppConfig, 'androidCertificates' | 'androidPackage' | 'tlsNextSpki'>,
) {
  const router = express.Router();

  router.get('/.well-known/assetlinks.json', (_req, res) => {
    const document = assetlinks(config);
    if (!document)
      return res.status(404).type('text/plain').send('Keine App eingetragen (PASSKEY_ANDROID_CERTIFICATES).\n');
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(document);
  });

  // For the operator to check what the apps learn; the apps read the header on /api over the pinned connection.
  router.get('/.well-known/brickinventory-next-key.json', (_req, res) => {
    if (!config.tlsNextSpki.length)
      return res.status(404).type('text/plain').send('Kein nächster Schlüssel angekündigt (TLS_NEXT_SPKI).\n');
    res.set('Cache-Control', 'no-cache');
    res.json({ next_spki: config.tlsNextSpki });
  });
  return router;
}
