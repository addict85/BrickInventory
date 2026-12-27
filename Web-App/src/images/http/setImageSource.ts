// A set image is served from images/sets when it lies there, and remembered there after a CDN fetch.

import path from 'node:path';
import { SET_IMAGES_DIR } from '../../infra/appPaths';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AccountServices } from '../../account';
import { withoutMissingFile } from '../../infra/error';
import { streamFileToResponse } from '../../http/httpResponse';
import { deliverFromCache } from './imageCacheDelivery';
import { countProxyError } from '../imgProxyStats';
import type { Request, Response } from 'express';
import { setImageComplete } from '../setImages';
import { urlOrNull } from '../../infra/validate';
import type { ImageMissesServices, ImagesServices } from '../area';

/** What the proxy needs from the application: catalog (cache, preview, reservation) and account (login, tick). */
export interface ImageServices {
  images: ImagesServices;
  imageMisses: ImageMissesServices;
  account: AccountServices;
}

/** What the proxy has completely becomes the set image: a second fetch from the CDN
 * failed where the first worked. The preview is created by the job image_demand. */
async function storeAsSetImage(d: ImageServices, cacheFile: string, setNumber: string): Promise<void> {
  const target = path.join(SET_IMAGES_DIR, `${setNumber.replace(/[^a-z0-9-]/gi, '_')}.jpg`);
  const part = `${target}.${process.pid}-${randomUUID()}.teil`;
  await fs.promises.mkdir(SET_IMAGES_DIR, { recursive: true });
  await fs.promises.copyFile(cacheFile, part);
  await fs.promises.rename(part, target);
  d.images.rememberCacheGrowth((await fs.promises.stat(target)).size);
}

const readable = (file: string) =>
  fs.promises.access(file).then(
    () => true,
    () => false,
  );

/** @returns true if image or preview are still missing under images/sets */
async function setImageMissing(d: ImageServices, setNumber: string, source: string): Promise<boolean> {
  if (!(await setImageComplete(setNumber))) return true;
  // If both are already there, often only the entry is missing: afterwards the UI no longer
  // asks here. Without waiting — a write error must not hold up delivery.
  void d.images.reportSetImageLoaded(setNumber, source).then(ok => {
    if (!ok) countProxyError('img-proxy:set-image-local', new Error('storing the set image failed'));
  });
  return false;
}

/** Only what the proxy has as an image (cache or throttled fetch) is reserved,
 * and once per set within a period (imageOnceReserve): otherwise an account with
 * invented set numbers would fill the image job's notes. */
function reserveOnce(d: ImageServices, url: string, setNumber: string): void {
  d.images.imageOnceReserve(url, setNumber);
}

export function fromSetImages(
  d: ImageServices,
  req: Request,
  res: Response,
  setNumber: string,
  wantThumb: boolean,
): Promise<boolean> {
  const master = path.join(SET_IMAGES_DIR, setNumber.replace(/[^a-z0-9-]/gi, '_'));
  return deliverFromCache(d.images, {
    res,
    req,
    cacheFile: `${master}.jpg`,
    thumbFile: `${master}_thumb.jpg`,
    wantThumb,
    createMay: false,
    note: () => {},
    streamFileToResponse,
  });
}

/** From the proxy's cache to images/sets, then reserve; without a cache file nothing. */
export async function setImageFromCache(
  d: ImageServices,
  url: string,
  setNumber: string,
  cacheFile: string,
): Promise<void> {
  try {
    await storeAsSetImage(d, cacheFile, setNumber);
  } catch (e) {
    return withoutMissingFile('img-proxy:set-image')(e);
  }
  reserveOnce(d, url, setNumber);
}

/** Set images and previews go to images/sets for all accounts without a cap, so only sets in the
 * account's scope are stored, or invented numbers would fill the disk. With only the preview left the
 * proxy fetches the original again, since the CDN rejects the image job's identifier. */
export async function setImagePlan(d: ImageServices, uid: number, url: string, cacheFile: string) {
  const setNumber = setNumberFromImageAddress(String(url || ''));
  const setMissing = setNumber ? await setImageMissing(d, setNumber, url) : false;
  const store = setMissing && !!setNumber && (await d.images.setNumberInScope(uid, setNumber));
  const originalMissing = store && !(await readable(cacheFile));
  if (store && setNumber && !originalMissing) await setImageFromCache(d, url, setNumber, cacheFile);
  return { setNumber, setMissing, store, originalMissing };
}

/** The image is stored under this number for all accounts; that is why only
 * the whole path without the query part counts, otherwise `…/parts/x.png?/media/sets/10294-1.jpg`
 * would store a foreign image as a set.
 * @internal only tests read it */
export function setNumberFromImageAddress(address: string): string | null {
  const u = urlOrNull(address);
  if (u?.protocol !== 'https:' || u.hostname !== 'cdn.rebrickable.com' || u.search || u.hash) return null;
  // Only the main image: under /media/sets/<set>/<n>.jpg there are additional images; the first one requested
  // would otherwise become the set image for all accounts.
  const m = /^\/media\/sets\/([A-Za-z0-9-]{1,40})\.jpg$/.exec(u.pathname);
  return m?.[1] ?? null;
}
