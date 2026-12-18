/** /api/v2/share — what a guest of a read-only share may do: request and confirm a code, read the
 * shared views. Only GET reads data; the guard runs it under the share proof (src/shares/http). */
import path from 'node:path';
import type { Response } from 'express';
import { contractRouter } from '../../src/http/contractRouter';
import { deliverFile, FOREIGN_FILE_CSP } from '../../src/http/serveFile';
import { guestInfo } from '../../src/shares';
import {
  guestCookieName,
  guestCookieOptions,
  guestCookieValue,
  guestCredential,
  guestGuard,
} from '../../src/shares/http';
import type { Services } from '../../src/services';

export function buildShareGuestRouter(d: Pick<Services, 'shares' | 'guestViews' | 'config'>) {
  const router = contractRouter('/api/v2', null);
  const guest = (view?: Parameters<typeof guestGuard>[2], heavy = false) =>
    guestGuard(d.shares, d.config, view, { heavy });

  router.endpoint('POST /api/v2/share/open', req =>
    d.shares.openShare(req.input.token, req.ip ?? '', req.input.client ?? 'web'),
  );

  /** The web gets the session as a cookie it cannot read; the app as a value it stores encrypted. */
  router.endpoint('POST /api/v2/share/confirm', async (req, res) => {
    const client = req.input.client ?? 'web';
    const { secret, guest: g } = await d.shares.confirmShare(
      req.input.token,
      req.input.code,
      req.ip ?? '',
      client,
      req.input.request_key,
    );
    if (client === 'app') return { share: guestInfo(g), guest_token: secret };
    res.cookie(guestCookieName(d.config), guestCookieValue(secret), guestCookieOptions(d.config, g.expiresAt));
    return { share: guestInfo(g) };
  });

  router.endpoint('POST /api/v2/share/logout', async (req, res) => {
    await d.shares.endGuestSession(guestCredential(req, d.config));
    res.clearCookie(guestCookieName(d.config), guestCookieOptions(d.config));
    return {};
  });

  router.endpoint('GET /api/v2/share/info', guest(), async req => {
    await d.shares.noteOpened(req.guest);
    return { share: { ...guestInfo(req.guest), currency: await d.guestViews.guestCurrency(req.guest) } };
  });
  router.endpoint('GET /api/v2/share/sets', guest('sets'), req => d.guestViews.guestSets(req.guest, req.queryArgs));
  router.endpoint('GET /api/v2/share/stats', guest('sets'), req => d.guestViews.guestStats(req.guest));
  router.endpoint('GET /api/v2/share/sets/:setNumber', guest('sets'), req =>
    d.guestViews.guestSetDetail(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/acquisitions', guest('sets'), req =>
    d.guestViews.guestSetAcquisitions(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/price-history', guest('sets'), req =>
    d.guestViews.guestSetPriceHistory(req.guest, req.pathArgs.setNumber),
  );
  /** Delivered like the owner's /data files: an attachment that never runs under the app's origin. Catalog
   * and own instructions count their ids apart, so each has its route. */
  const deliver = (res: Response, file: string) => {
    res.setHeader('Content-Security-Policy', FOREIGN_FILE_CSP);
    res.attachment(path.basename(file));
    deliverFile(res, file);
  };
  router.endpoint(
    'GET /api/v2/share/sets/:setNumber/instructions/:id',
    guestGuard(d.shares, d.config, 'sets', { ranged: true }),
    async (req, res) =>
      deliver(res, await d.guestViews.guestInstructionFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint(
    'GET /api/v2/share/sets/:setNumber/uploads/:id',
    guestGuard(d.shares, d.config, 'sets', { ranged: true }),
    async (req, res) =>
      deliver(res, await d.guestViews.guestUploadFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint('GET /api/v2/share/parts', guest('parts'), req => d.guestViews.guestParts(req.guest, req.queryArgs));
  // The fixed paths before /:partNumber/:colorId and /:figNumber, so a word never reads as a number.
  router.endpoint('GET /api/v2/share/parts/stats', guest('parts'), req => d.guestViews.guestPartStats(req.guest));
  router.endpoint('GET /api/v2/share/parts/colors', guest('parts'), req => d.guestViews.guestPartColors(req.guest));
  router.endpoint('GET /api/v2/share/parts/categories', guest('parts'), req =>
    d.guestViews.guestPartCategories(req.guest),
  );
  router.endpoint('GET /api/v2/share/parts/manual', guest('parts'), req =>
    d.guestViews.guestManualParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/parts/:partNumber/:colorId', guest('parts'), req =>
    d.guestViews.guestPart(req.guest, req.pathArgs.partNumber, req.pathArgs.colorId),
  );
  router.endpoint('GET /api/v2/share/minifigs', guest('minifigs'), req =>
    d.guestViews.guestMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/stats', guest('minifigs'), req =>
    d.guestViews.guestMinifigStats(req.guest),
  );
  router.endpoint('GET /api/v2/share/minifigs/manual', guest('minifigs'), req =>
    d.guestViews.guestManualMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/:figNumber', guest('minifigs'), req =>
    d.guestViews.guestMinifig(req.guest, req.pathArgs.figNumber),
  );
  router.endpoint('GET /api/v2/share/wanted', guest('wanted'), req =>
    d.guestViews.guestWanted(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/wanted/:setNumber', guest('wanted'), req =>
    d.guestViews.guestWantedDetail(req.guest, req.pathArgs.setNumber),
  );
  // Only the value curve counts as heavy (guestBudget.ts); the lists read what the owner's tables read.
  router.endpoint('GET /api/v2/share/finances', guest('finances', true), req =>
    d.guestViews.guestFinances(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/sets', guest('finances'), req =>
    d.guestViews.guestValuationSets(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/parts', guest('finances'), req =>
    d.guestViews.guestValuationParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/minifigs', guest('finances'), req =>
    d.guestViews.guestValuationMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/overview', guest('finances', true), req =>
    d.guestViews.guestOverview(req.guest, req.queryArgs),
  );
  return router;
}
