/** The image proxy (src/images/http/imageProxy.ts): registered on the app ahead of the
 * /api/v2 entrance, with its own guard: it streams image bytes with its own cache headers, not a contract response. */
import type { Express, Request, Response } from 'express';
import { passThroughImage, setNumberFromImageAddress } from '../src/images/http/imageProxy';
import { guardFor } from '../src/account/http/inbox';
import { IMG_PROXY_PATH } from '../src/images';
import { loginOrGuest } from '../src/shares/http/guestGuard';
import type { Services } from '../src/services';
import { FOREIGN_FILE_CSP } from '../src/http/serveFile';

function registerImgProxy(
  app: Express,
  d: Pick<Services, 'account' | 'login' | 'accesses' | 'images' | 'shares' | 'config'>,
) {
  const { requireSessionOrTokenForFiles, inboundLock } = guardFor(d);
  // Bytes from a foreign CDN never render as a document of ours, cached or streamed: no scripts, no fetches.
  const passThrough = (req: Request, res: Response) => {
    res.setHeader('Content-Security-Policy', FOREIGN_FILE_CSP);
    return passThroughImage(d, req, res);
  };
  app.get(
    IMG_PROXY_PATH,
    loginOrGuest(d.shares, d.config, [requireSessionOrTokenForFiles, inboundLock], { proxy: true }),
    passThrough,
  );
}

export { registerImgProxy, passThroughImage, setNumberFromImageAddress };
