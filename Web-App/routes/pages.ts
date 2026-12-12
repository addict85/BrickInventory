/** The pages of the UI: images under /images/ and the links from emails.
 * The fallback to the start page stays the last route in server.ts. */
import express from 'express';
import { sendStartPage, tokenToFragment } from '../src/profile/http/startPage';
import { deliverImage } from '../src/images/http/imageDelivery';
import { guardFor } from '../src/account/http/inbox';
import { loginOrGuest } from '../src/shares/http/guestGuard';
import { sendSharePage } from '../src/shares/http/sharePage';
import type { Services } from '../src/services';

export function buildPagesRouter(d: Pick<Services, 'account' | 'profile' | 'images' | 'shares' | 'config'>) {
  const router = express.Router();
  const { requireLoginOrToken, inboundLock } = guardFor(d.account);

  // Like the other file routes: whoever first has to change the password or set up
  // the second factor does not get images either.
  const loginChecked = (req: express.Request, res: express.Response, next: express.NextFunction) =>
    requireLoginOrToken(req, res, (e?: unknown) => (e ? next(e) : inboundLock(req, res, next)));
  router.get('/images/*path', loginOrGuest(d.shares, d.config, loginChecked), (req, res) => deliverImage(d, req, res));

  // The landing page of a share link (docs/sharing.md): the token stays in the fragment, the page sends
  // it by POST; no referrer leaves the page, nothing is consumed by opening it.
  router.get('/share', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    await sendSharePage(res);
  });

  // Only a button on the page takes effect (POST), otherwise the mail provider's
  // link scanner would already confirm a foreign address.
  router.get(
    [
      '/verify',
      '/reset-password',
      '/uebernahme-abbrechen',
      // biome-ignore lint/plugin/german-names: address in mails already sent
      '/anmeldung-freigeben',
      '/email-nicht-ich',
      '/konto-sperren',
    ],
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (tokenToFragment(req, res)) return;
      await sendStartPage(d.profile, res);
    },
  );
  return router;
}
