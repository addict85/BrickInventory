/** The image proxy (src/images/http/imageProxy.ts) under all three addresses: the older two
 * are built by installed apps and may still sit in rows; src/http/apiV1Alias.ts marks them deprecated. */
import type { Express, Request, Response } from 'express';
import { passThroughImage, setNumberFromImageAddress } from '../src/images/http/imageProxy';
import { guardFor } from './api/middleware';
import { IMG_PROXY_PATH, IMG_PROXY_PATH_V1, IMG_PROXY_PATH_LEGACY } from '../src/images';
import type { Services } from '../src/services';

function registerImgProxy(app: Express, d: Pick<Services, 'account' | 'images'>) {
  const { requireLoginOrToken, inboundLock } = guardFor(d.account);
  const passThrough = (req: Request, res: Response) => passThroughImage(d, req, res);
  app.get(IMG_PROXY_PATH, requireLoginOrToken, inboundLock, passThrough);
  app.get(IMG_PROXY_PATH_V1, requireLoginOrToken, inboundLock, passThrough);
  app.get(IMG_PROXY_PATH_LEGACY, requireLoginOrToken, inboundLock, passThrough);
}

export { registerImgProxy, passThroughImage, setNumberFromImageAddress };
