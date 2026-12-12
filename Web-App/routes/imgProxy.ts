/** The image proxy (src/images/http/imageProxy.ts): registered on the app ahead of the
 * /api/v2 entrance, with its own guard: it streams image bytes with its own cache headers, not a contract response. */
import type { Express, NextFunction, Request, Response } from 'express';
import { passThroughImage, setNumberFromImageAddress } from '../src/images/http/imageProxy';
import { guardFor } from '../src/account/http/inbox';
import { IMG_PROXY_PATH } from '../src/images';
import { loginOrGuest } from '../src/shares/http/guestGuard';
import type { Services } from '../src/services';

function registerImgProxy(app: Express, d: Pick<Services, 'account' | 'images' | 'shares' | 'config'>) {
  const { requireLoginOrToken, inboundLock } = guardFor(d.account);
  const passThrough = (req: Request, res: Response) => passThroughImage(d, req, res);
  const loginChecked = (req: Request, res: Response, next: NextFunction) =>
    requireLoginOrToken(req, res, (e?: unknown) => (e ? next(e) : inboundLock(req, res, next)));
  app.get(IMG_PROXY_PATH, loginOrGuest(d.shares, d.config, loginChecked), passThrough);
}

export { registerImgProxy, passThroughImage, setNumberFromImageAddress };
