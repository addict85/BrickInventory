/** /api/v2/share — what a guest of a read-only share may do: request and confirm a code, read the
 * shared views. Only GET reads data; the guard runs it under the share proof (src/shares/http). */
import path from 'node:path';
import type { Response } from 'express';
import { pageQueue } from '../../src/account/http';
import { contractRouter } from '../../src/http/contractRouter';
import { deliverFile, FOREIGN_FILE_CSP } from '../../src/http/serveFile';
import { proofOrigin } from '../../src/devices';
import { guestInfo, handoffShare, redeemHandoff } from '../../src/shares';
import {
  guestCookieName,
  guestCookieOptions,
  guestCookieValue,
  guestCredential,
  guestGuard,
  type GuestRequest,
} from '../../src/shares/http';
import type { Services } from '../../src/services';

export function buildShareGuestRouter(d: Pick<Services, 'shares' | 'guestViews' | 'config' | 'clock' | 'throttle'>) {
  const router = contractRouter('/api/v2', null);
  const guest = (view?: Parameters<typeof guestGuard>[2], heavy = false) =>
    guestGuard(d.shares, d.config, view, { heavy });
  // Behind the guard, which sets the guest: all guests of a share together take its owner's few places.
  const queue = pageQueue('guestFinances', req => (req as GuestRequest).guest.owner);
  const views = d.guestViews;

  entryRoutes(router, d);

  router.endpoint('GET /api/v2/share/info', guest(), async req => {
    await d.shares.noteOpened(req.guest);
    const origin = req.guest.client === 'app' ? proofOrigin(d) : null;
    return {
      share: {
        ...guestInfo(req.guest),
        currency: await views.guestCurrency(req.guest),
        ...(origin ? { request_proof_origin: origin } : {}),
      },
    };
  });
  router.endpoint('GET /api/v2/share/sets', guest('sets'), req => views.guestSets(req.guest, req.queryArgs));
  router.endpoint('GET /api/v2/share/stats', guest('sets'), req => views.guestStats(req.guest));
  router.endpoint('GET /api/v2/share/sets/:setNumber', guest('sets'), req =>
    views.guestSetDetail(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/acquisitions', guest('sets'), req =>
    views.guestSetAcquisitions(req.guest, req.pathArgs.setNumber),
  );
  router.endpoint('GET /api/v2/share/sets/:setNumber/price-history', guest('sets'), req =>
    views.guestSetPriceHistory(req.guest, req.pathArgs.setNumber),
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
      deliver(res, await views.guestInstructionFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint(
    'GET /api/v2/share/sets/:setNumber/uploads/:id',
    guestGuard(d.shares, d.config, 'sets', { ranged: true }),
    async (req, res) => deliver(res, await views.guestUploadFile(req.guest, req.pathArgs.setNumber, req.pathArgs.id)),
  );
  router.endpoint('GET /api/v2/share/parts', guest('parts'), req => views.guestParts(req.guest, req.queryArgs));
  // The fixed paths before /:partNumber/:colorId and /:figNumber, so a word never reads as a number.
  router.endpoint('GET /api/v2/share/parts/stats', guest('parts'), req => views.guestPartStats(req.guest));
  router.endpoint('GET /api/v2/share/parts/colors', guest('parts'), req => views.guestPartColors(req.guest));
  router.endpoint('GET /api/v2/share/parts/categories', guest('parts'), req => views.guestPartCategories(req.guest));
  router.endpoint('GET /api/v2/share/parts/manual', guest('parts'), req =>
    views.guestManualParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/parts/:partNumber/:colorId', guest('parts'), req =>
    views.guestPart(req.guest, req.pathArgs.partNumber, req.pathArgs.colorId),
  );
  router.endpoint('GET /api/v2/share/minifigs', guest('minifigs'), req =>
    views.guestMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/stats', guest('minifigs'), req => views.guestMinifigStats(req.guest));
  router.endpoint('GET /api/v2/share/minifigs/manual', guest('minifigs'), req =>
    views.guestManualMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/minifigs/:figNumber', guest('minifigs'), req =>
    views.guestMinifig(req.guest, req.pathArgs.figNumber),
  );
  router.endpoint('GET /api/v2/share/wanted', guest('wanted'), req => views.guestWanted(req.guest, req.queryArgs));
  router.endpoint('GET /api/v2/share/wanted/:setNumber', guest('wanted'), req =>
    views.guestWantedDetail(req.guest, req.pathArgs.setNumber),
  );
  // Only the value curve counts as heavy (guestBudget.ts); the lists read what the owner's tables read.
  router.endpoint('GET /api/v2/share/finances', guest('finances', true), queue, req =>
    views.guestFinances(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/sets', guest('finances'), queue, req =>
    views.guestValuationSets(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/parts', guest('finances'), queue, req =>
    views.guestValuationParts(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/minifigs', guest('finances'), queue, req =>
    views.guestValuationMinifigs(req.guest, req.queryArgs),
  );
  router.endpoint('GET /api/v2/share/finances/overview', guest('finances', true), queue, req =>
    views.guestOverview(req.guest, req.queryArgs),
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
