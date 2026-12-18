/** /api/v2/share — what a guest of a read-only share may do: request and confirm a code, read the
 * shared views. Only GET reads data; the guard runs it under the share proof (src/shares/http). */
import path from 'node:path';
import type { Response } from 'express';
import { contractRouter } from '../../src/http/contractRouter';
import { deliverFile, FOREIGN_FILE_CSP } from '../../src/http/serveFile';
import { guestInfo, handoffShare, redeemHandoff } from '../../src/shares';
import {
  guestCookieName,
  guestCookieOptions,
  guestCookieValue,
  guestCredential,
  guestGuard,
} from '../../src/shares/http';
import type { Services } from '../../src/services';

export function buildShareGuestRouter(d: Pick<Services, 'shares' | 'config' | 'clock' | 'throttle'>) {
  const router = contractRouter('/api/v2', null);
  const guest = (view?: Parameters<typeof guestGuard>[2], heavy = false) =>
    guestGuard(d.shares, d.config, view, { heavy });

  entryRoutes(router, d);

  router.endpoint('GET /api/v2/share/info', guest(), async req => {
    await d.shares.noteOpened(req.guest);
    return { share: { ...guestInfo(req.guest), currency: await d.shares.guestCurrency(req.guest) } };
  });
  router.endpoint('GET /api/v2/share/sets', guest('sets'), req => d.shares.guestSets(req.guest, req.queryArgs));
  router.endpoint('GET /api/v2/share/stats', guest('sets'), req => d.shares.guestStats(req.guest));
  router.endpoint('GET /api/v2/share/sets/:setNumber', guest('sets'), req =>
    d.shares.guestSetDetail(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/acquisitions', guest('sets'), req =>
    d.shares.guestSetAcquisitions(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/price-history', guest('sets'), req =>
    d.shares.guestSetPriceHistory(req.guest, req.pathArgs.setNumber),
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
      deliver(res, await d.shares.guestInstructionFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint(
    'GET /api/v2/share/sets/:setNumber/uploads/:id',
    guestGuard(d.shares, d.config, 'sets', { ranged: true }),
    async (req, res) =>
      deliver(res, await d.shares.guestUploadFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint('GET /api/v2/share/parts', guest('parts'), req => d.shares.guestParts(req.guest, req.queryArgs));
  // The fixed paths before /:partNumber/:colorId and /:figNumber, so a word never reads as a number.
  router.endpoint('GET /api/v2/share/parts/stats', guest('parts'), req => d.shares.guestPartStats(req.guest));
  router.endpoint('GET /api/v2/share/parts/colors', guest('parts'), req => d.shares.guestPartColors(req.guest));
  router.endpoint('GET /api/v2/share/parts/categories', guest('parts'), req => d.shares.guestPartCategories(req.guest));
  router.endpoint('GET /api/v2/share/parts/manual', guest('parts'), req =>
    d.shares.guestManualParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/parts/:partNumber/:colorId', guest('parts'), req =>
    d.shares.guestPart(req.guest, req.pathArgs.partNumber, req.pathArgs.colorId),
  );
  router.endpoint('GET /api/v2/share/minifigs', guest('minifigs'), req =>
    d.shares.guestMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/stats', guest('minifigs'), req => d.shares.guestMinifigStats(req.guest));
  router.endpoint('GET /api/v2/share/minifigs/manual', guest('minifigs'), req =>
    d.shares.guestManualMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/:figNumber', guest('minifigs'), req =>
    d.shares.guestMinifig(req.guest, req.pathArgs.figNumber),
  );
  router.endpoint('GET /api/v2/share/wanted', guest('wanted'), req => d.shares.guestWanted(req.guest, req.queryArgs));
  router.endpoint('GET /api/v2/share/wanted/:setNumber', guest('wanted'), req =>
    d.shares.guestWantedDetail(req.guest, req.pathArgs.setNumber),
  );
  // Only the value curve counts as heavy (guestBudget.ts); the lists read what the owner's tables read.
  router.endpoint('GET /api/v2/share/finances', guest('finances', true), req =>
    d.shares.guestFinances(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/sets', guest('finances'), req =>
    d.shares.guestValuationSets(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/parts', guest('finances'), req =>
    d.shares.guestValuationParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/minifigs', guest('finances'), req =>
    d.shares.guestValuationMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/overview', guest('finances', true), req =>
    d.shares.guestOverview(req.guest, req.queryArgs),
  );
  return router;
}

/** Before a guest session exists: code, confirmation, the app handoff and logout. */
function entryRoutes(
  router: ReturnType<typeof contractRouter>,
  d: Pick<Services, 'shares' | 'config' | 'clock' | 'throttle'>,
) {
  router.endpoint('POST /api/v2/share/open', req =>
    d.shares.openShare(req.input.token, req.ip ?? '', req.input.client ?? 'web'),
  );

  router.endpoint('POST /api/v2/share/handoff', req => handoffShare(d, req.input.token, req.ip ?? ''));
  router.endpoint('POST /api/v2/share/handoff/redeem', req => redeemHandoff(d, req.input.handoff, req.ip ?? ''));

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
}
