/** The pages of the UI: images under /images/ and the links from emails.
 * The fallback to the start page stays the last route in server.ts. */
import express from 'express';
import { sendStartPage, tokenToFragment } from '../src/profile/http';
import { deliverImage } from '../src/images/http';
import { guardFor } from '../src/account/http';
import { loginOrGuest, sendSharePage, shareWorkerText } from '../src/shares/http';
import { responseLanguage } from '../src/infra/errorTexts';
import type { Services } from '../src/services';

export function buildPagesRouter(
  d: Pick<Services, 'account' | 'login' | 'accesses' | 'profile' | 'images' | 'imageMisses' | 'shares' | 'config'>,
) {
  const router = express.Router();
  const { requireSessionOrTokenForFiles, inboundLock } = guardFor(d);

  // Like the other file routes: whoever first has to change the password or set up
  // the second factor does not get images either.
  router.get(
    '/images/*path',
    loginOrGuest(d.shares, d.config, [requireSessionOrTokenForFiles, inboundLock]),
    (req, res) => deliverImage(d, req, res),
  );

  // The landing page of a share link (docs/sharing.md): the token stays in the fragment, the page sends
  // it by POST; no referrer leaves the page, nothing is consumed by opening it.
  router.get('/share', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    await sendSharePage(res, d.config.serviceWorker);
  });

  // The guest page's own worker; not cached by HTTP for the same reason as /sw.js below.
  router.get('/share-sw.js', async (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript').send(await shareWorkerText(d.config.serviceWorker));
  });

  // The offline start of the installed app: never cached by HTTP, so a deploy or the kill switch
  // (SERVICE_WORKER=0) reaches every browser at its next visit.
  router.get('/sw.js', async (req, res) => {
    res.vary('Accept-Language');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript').send(await d.profile.serviceWorkerText(responseLanguage(req)));
  });

  // Only a button on the page takes effect (POST), otherwise the mail provider's
  // link scanner would already confirm a foreign address.
  router.get(
    [
      '/verify',
      '/reset-password',
      // German on purpose: address in mails already sent
      '/uebernahme-abbrechen',
      // German on purpose: address in mails already sent
      '/anmeldung-freigeben',
      '/email-nicht-ich',
      '/konto-sperren',
    ],
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (tokenToFragment(req, res)) return;
      await sendStartPage(d.profile, req, res);
    },
  );
  return router;
}
