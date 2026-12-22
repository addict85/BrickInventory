/** Images of foreign CDNs come through the own server: the CSP then names no foreign image
 * source, the browser never tells a CDN who looks, and each image is fetched once for all. */
import { log } from '../../infra/log';
import path from 'node:path';
import { WEB_DIR, SET_IMAGES_DIR, IMG_PROXY_CACHE_DIR, dirReady } from '../../infra/appPaths';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { processWide } from '../../infra/processWide';
import type { AccountServices } from '../../account';
import { imageBudgetKey, imageUser } from './imageUser';
import { textBefore, withoutMissingFile, errorMessage, reportError } from '../../infra/error';
import { streamFileToResponse } from '../../http/httpResponse';
import { queueForCdnFetch } from '../../http/accountLimit';
import { imageType } from '../imgCacheServe';
import { deliverFromCache } from './imageCacheDelivery';
import { imgProxyFailures, countProxyError } from '../imgProxyStats';
import { proxyCacheKey, proxyTarget } from '../images';
import type { Request, Response } from 'express';
import type { Readable } from 'node:stream';
import { FetchError, type FetchStream } from '../../infra/fetch';
import { IMAGE_HEADERS, IMAGE_HEADERS_WITHOUT_REFERER } from '../../externalSources';
import zlib from 'node:zlib';
import { setImageComplete } from '../setImages';
import { urlOrNull } from '../../infra/validate';
import type { ImageMissesServices, ImagesServices } from '../area';

/** What the proxy needs from the application: catalog (cache, preview, reservation) and account (login, tick). */
export interface ImageServices {
  images: ImagesServices;
  imageMisses: ImageMissesServices;
  account: AccountServices;
}
/** 20 MB, because large set images would otherwise never land in memory completely. */
const PROXY_CACHE_MAX_BYTES = 20 * 1024 * 1024;

/** 200 with a placeholder instead of 404: both UIs show the placeholder
 * anyway, and the browser console stays free of error lines. */
async function sendPlaceholder(res: Response) {
  // Once from disk: a few hundred bytes, needed dozens of times while paging.
  const placeholder = await processWide('placeholderImage', () =>
    fs.promises.readFile(path.join(WEB_DIR, 'assets', 'set-placeholder.svg')).catch((e: unknown) => {
      // Exception: without a readable placeholder the proxy answers 404; the image really is missing.
      reportError('image-proxy:placeholder', e);
      return Buffer.alloc(0);
    }),
  );
  if (!placeholder.length) {
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(404).end();
  }
  res.setHeader('Content-Type', 'image/svg+xml');
  // The server asks the CDN again only after days (imageMisses.ts); a day here spares the scroll the round trip.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  return res.status(200).end(placeholder);
}

async function cdnUnreachable(e: unknown, res: Response, spare: () => Promise<boolean>): Promise<void> {
  const time = e instanceof FetchError && e.reason === 'time_limit';
  if (time) imgProxyFailures.timeout++;
  else imgProxyFailures.error++;
  imgProxyFailures.lastError = errorMessage(e);
  log.error(`[img-proxy] ${time ? 'timeout after 25 s' : 'connection error'}: ${errorMessage(e)}`);
  if (await spare()) return;
  if (!res.headersSent) res.status(time ? 504 : 502).end();
}

/** First with referer, then without; a 404 is remembered. `spare` answers instead of
 * the error if it can (e.g. with the preview from the cache).
 * @returns null if already answered */
async function fromCdn(
  d: ImageServices,
  url: string,
  cacheKey: string,
  res: Response,
  spare: () => Promise<boolean> = async () => false,
): Promise<FetchStream | null> {
  // Uncompressed: a compressed body would silently yield a white area.
  const HEADER_SETS = [
    { ...IMAGE_HEADERS, 'Accept-Language': 'en-US,en;q=0.9', 'Accept-Encoding': 'identity' },
    { ...IMAGE_HEADERS_WITHOUT_REFERER, 'Accept-Encoding': 'identity' },
  ] as const;

  const openCdn = (headers: Record<string, string>) =>
    d.images.openImage(url, { maxBytes: PROXY_CACHE_MAX_BYTES, timeoutMs: 25_000, headers, pool: true });
  let r: FetchStream;
  try {
    r = await openCdn(HEADER_SETS[0]);
    // Follow up once without referer BEFORE the address counts as dead: the
    // hotlink protection likes to answer an unsuitable referer with 404.
    if (r.status === 404 || r.status === 403) {
      r.discard();
      r = await openCdn(HEADER_SETS[1]);
    }
  } catch (e) {
    await cdnUnreachable(e, res, spare);
    return null;
  }
  if (r.status === 200) return r;
  r.discard();
  noteCdnRefusal(d, r.status, url, cacheKey);
  if (await spare()) return null;
  void (r.status === 404 ? sendPlaceholder(res) : res.status(r.status || 502).end());
  return null;
}

/** Remember ONLY 404: with a tile wall, 403 is often just throttling. 404 is information,
 * not an error: as `error` it would clog the log. */
function noteCdnRefusal(d: ImageServices, status: number, url: string, cacheKey: string): void {
  if (status === 404) d.imageMisses.rememberMissing(cacheKey);
  if (status === 404) imgProxyFailures.notFound++;
  else imgProxyFailures.other++;
  imgProxyFailures.lastError = `HTTP ${status} — ${url}`;
  const message = `[img-proxy] CDN answered ${status} (also without Referer): ${url}`;
  if (status === 404) log.info(message);
  else log.error(message);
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

/** The decompressed stream goes into the cache on the side — first into .tmp, then atomically. */
function intoCache(
  d: ImageServices,
  body: Readable,
  res: Response,
  o: {
    url: string;
    cacheDir: string;
    cacheFile: string;
    thumbFile: string;
    contentType: string;
    enc: string;
    expected: number;
    wantThumb: boolean;
    createMay: boolean;
    note: () => void;
    setNumber: string | null;
  },
): void {
  const { url, cacheFile, thumbFile, contentType, enc, expected, wantThumb, createMay, note } = o;
  // Unique per REQUEST: otherwise concurrent ones would write into the same file.
  const tmpFile = `${cacheFile}.tmp-${process.pid}-${randomUUID()}`;
  const ws = fs.createWriteStream(tmpFile);
  let aborted = false;
  const discard = (reason: string) => {
    if (aborted) return;
    aborted = true;
    ws.destroy();
    fs.promises.unlink(tmpFile).catch(withoutMissingFile('image-proxy:unlink'));
    imgProxyFailures.other++;
    imgProxyFailures.lastError = `${reason}: ${url}`;
    log.error(`[img-proxy] ${reason} — neither cached nor resized: ${url}`);
  };
  body.on('error', (e: Error) => {
    discard(`fetch aborted (${e.message})`);
    res.destroy();
  });
  // The DECOMPRESSED stream goes into the cache — the file is always a real image.
  body.pipe(ws);
  ws.on('finish', async () => {
    if (aborted) return;
    try {
      // Only complete: a truncated one would go out with 200 permanently.
      const st = await fs.promises.stat(tmpFile);
      if (!enc && expected > 0 && st.size !== expected) {
        log.error(`[img-proxy] incomplete (${st.size}/${expected} bytes), not cached: ${url}`);
        await fs.promises.unlink(tmpFile).catch(withoutMissingFile('image-proxy:unlink'));
        return;
      }
      await fs.promises.writeFile(cacheFile + '.ct', contentType);
      await fs.promises.rename(tmpFile, cacheFile);
      d.images.rememberCacheGrowth(st.size);
      if (o.setNumber)
        await setImageFromCache(d, url, o.setNumber, cacheFile).catch(e => countProxyError('img-proxy:set-image', e));
      // Create it right away, otherwise later for a whole tile wall at once.
      if (wantThumb) {
        if (createMay) d.images.queueThumb(cacheFile, thumbFile);
        else note();
      }
    } catch (_) {
      fs.promises.unlink(tmpFile).catch(withoutMissingFile('image-proxy:unlink'));
    }
  });
  ws.on('error', () => fs.promises.unlink(tmpFile).catch(withoutMissingFile('image-proxy:unlink')));
}

/** Decompress, even if identity was requested: not every CDN sticks to it.
 * A wrong length makes the browser wait; it is counted. */
function unpacked(raw: Readable, enc: string, res: Response, url: string, expected: number): Readable {
  let body: Readable = raw;
  if (enc === 'gzip' || enc === 'deflate' || enc === 'br') {
    const dec =
      enc === 'br' ? zlib.createBrotliDecompress() : enc === 'gzip' ? zlib.createGunzip() : zlib.createInflate();
    // The CDN's size limit counts compressed bytes; a few kB can unpack to gigabytes.
    let unpackedBytes = 0;
    dec.on('data', (c: Buffer) => {
      unpackedBytes += c.length;
      if (unpackedBytes > PROXY_CACHE_MAX_BYTES)
        dec.destroy(new Error(`unpacked larger than ${PROXY_CACHE_MAX_BYTES / 1024 / 1024} MB`));
    });
    // pipe() passes no error on: a cut-off or oversized compressed body would leave the response hanging.
    raw.on('error', e => dec.destroy(e));
    dec.on('error', () => {
      raw.destroy();
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    });
    body = raw.pipe(dec);
    // The announced length applies to the compressed body.
    res.removeHeader('Content-Length');
    log.info(`[img-proxy] decompressing ${enc}: ${url}`);
  }
  let sentToClient = 0;
  body.on('data', (c: Buffer) => {
    sentToClient += c.length;
  });
  res.on('finish', () => {
    if (!enc && expected > 0 && sentToClient !== expected) {
      imgProxyFailures.other++;
      imgProxyFailures.lastError = `length differs: ${sentToClient}/${expected} — ${url}`;
      log.error(`[img-proxy] ${sentToClient} of ${expected} bytes went to the client: ${url}`);
    }
  });
  return body;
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

function fromSetImages(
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
async function setImageFromCache(d: ImageServices, url: string, setNumber: string, cacheFile: string): Promise<void> {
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
async function setImagePlan(d: ImageServices, uid: number, url: string, cacheFile: string) {
  const setNumber = setNumberFromImageAddress(String(url || ''));
  const setMissing = setNumber ? await setImageMissing(d, setNumber, url) : false;
  const store = setMissing && !!setNumber && (await d.images.setNumberInScope(uid, setNumber));
  const originalMissing = store && !(await readable(cacheFile));
  if (store && setNumber && !originalMissing) await setImageFromCache(d, url, setNumber, cacheFile);
  return { setNumber, setMissing, store, originalMissing };
}

/** A slot in the CDN queue and the account's fetch budget; false once the response is settled. */
async function cdnTurn(d: ImageServices, res: Response, proxyUserId: number, spare: () => Promise<boolean>) {
  const release = await queueForCdnFetch(proxyUserId);
  if (!release) {
    if (!res.closed && !(await spare())) retryLater(res, 503, CDN_RETRY_SEC);
    return false;
  }
  whenClosed(res, release);
  // Scrolled past while waiting: the slot goes on at once, the CDN is not asked.
  if (res.closed) return false;
  // Only fetches from the CDN count: each one fills disk and bandwidth, hits do not.
  const tick = await d.account.countRequest('bild-abruf', imageBudgetKey(res, proxyUserId), 60_000);
  if (tick.count <= d.images.imageLimits().fetchesPerMinute) return true;
  if (!(await spare())) retryLater(res, 429, tick.waitSec);
  return false;
}

export async function passThroughImage(d: ImageServices, req: Request, res: Response) {
  // Without mandatory login an open proxy (bandwidth, IP obfuscation).
  const proxyUserId = imageUser(req, res);
  if (!proxyUserId) return res.status(401).end();
  const target = proxyTarget(String(req.query.url || ''));
  if (typeof target === 'number') return res.status(target).end();
  const url = target;
  // Fetch every image only once; Content-Type lies next to it (.ct).
  const cacheDir = IMG_PROXY_CACHE_DIR;
  await dirReady(cacheDir);
  const cacheKey = proxyCacheKey(url);
  const cacheFile = path.join(cacheDir, cacheKey);
  // ?thumb=1: part images are not available in reduced size on the CDN.
  const wantThumb = req.query.thumb === '1';
  // gen=0: the request computes nothing, it leaves a note for the
  // job 'image_demand' — throttled and only in the job process.
  const createMay = req.query.gen !== '0';
  const thumbFile = cacheFile + '_thumb.jpg';
  const { setNumber, setMissing, store, originalMissing } = await setImagePlan(d, proxyUserId, url, cacheFile);
  const note = () => {
    if (store && setNumber) d.images.rememberUsed(String(url), setNumber);
  };

  // If the set image including preview lies in images/sets, it comes from there instead of from
  // cache or CDN: maintenance clears the proxy cache after 30 days, images/sets not.
  if (setNumber && !setMissing && (await fromSetImages(d, req, res, setNumber, wantThumb))) return;
  const fromCache = () =>
    deliverFromCache(d.images, {
      res,
      req,
      cacheFile,
      thumbFile,
      wantThumb,
      createMay,
      note,
      streamFileToResponse,
    });
  // If the new fetch fails, the preview from the cache stays.
  const spare = async () => originalMissing && (await fromCache());
  if (!originalMissing && (await fromCache())) return;

  // The flag (one hour) spares the CDN the question on every page view.
  if (d.imageMisses.isKnownMissing(cacheKey)) return (await spare()) ? undefined : sendPlaceholder(res);
  if (!(await cdnTurn(d, res, proxyUserId, spare))) return;

  const r = await fromCdn(d, url, cacheKey, res, spare);
  if (!r) return;
  const setTarget = store ? setNumber : null;
  return forward(d, r, res, { url, cacheDir, cacheFile, thumbFile, wantThumb, createMay, note, setTarget });
}

/** A tile scrolled past often closes during the awaits before: 'close' has fired already then. */
function whenClosed(res: Response, then: () => void): void {
  if (res.closed) then();
  else res.once('close', then);
}

/** A request pushed out of the CDN queue was scrolled past; asked again, it waits for a short moment only. */
const CDN_RETRY_SEC = 2;

/** In seconds: an image is worth asking again soon, not after a rounded-up minute. */
function retryLater(res: Response, status: 429 | 503, seconds: number) {
  res.setHeader('Retry-After', String(seconds));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).end();
}

/** The CDN's response to the client and at the same time into the cache. */
function forward(
  d: ImageServices,
  r: FetchStream,
  res: Response,
  o: {
    url: string;
    cacheDir: string;
    cacheFile: string;
    thumbFile: string;
    wantThumb: boolean;
    createMay: boolean;
    note: () => void;
    setTarget: string | null;
  },
) {
  const { url, cacheDir, cacheFile, thumbFile, wantThumb, createMay, note, setTarget } = o;
  const rawType = String(r.head['content-type'] || 'image/jpeg');

  // Images only: the allowed CDNs partly host user uploads, and an SVG
  // or HTML would otherwise run under our origin.
  const mime = textBefore(rawType, ';').trim().toLowerCase();
  if (!mime.startsWith('image/') || mime === 'image/svg+xml') {
    r.discard();
    imgProxyFailures.other++;
    imgProxyFailures.lastError = `Kein Bild (${mime}) — ${url}`;
    log.warn(`[img-proxy] response is not an image (${mime}): ${url}`);
    return res.status(415).end();
  }

  // Only a complete file may go into the cache.
  const expected = parseInt(String(r.head['content-length'] || '0'), 10) || 0;
  const contentType = imageType(rawType);
  res.setHeader('Content-Type', contentType);
  // With length: a reverse proxy might buffer a chunked response for a long time.
  if (expected > 0) res.setHeader('Content-Length', String(expected));

  const enc = String(r.head['content-encoding'] || '').toLowerCase();
  const raw = r.stream();
  const body = unpacked(raw, enc, res, url, expected);
  // Short: streamed unchecked, a long max-age would nail errors in the browser.
  res.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');

  intoCache(d, body, res, {
    url,
    cacheDir,
    cacheFile,
    thumbFile,
    contentType,
    enc,
    expected,
    wantThumb,
    createMay,
    note,
    setNumber: setTarget,
  });

  // Abort while scrolling: the CDN connection must go back to the pool immediately.
  res.on('close', () => {
    if (res.writableFinished || !res.destroyed) return;
    log.info(`[img-proxy] client aborted, connection released: ${url}`);
    raw.destroy();
  });

  body.pipe(res);
}

/** The image is stored under this number for all accounts; that is why only
 * the whole path without the query part counts, otherwise `…/parts/x.png?/media/sets/10294-1.jpg`
 * would store a foreign image as a set. */
export function setNumberFromImageAddress(address: string): string | null {
  const u = urlOrNull(address);
  if (u?.protocol !== 'https:' || u.hostname !== 'cdn.rebrickable.com' || u.search || u.hash) return null;
  // Only the main image: under /media/sets/<set>/<n>.jpg there are additional images; the first one requested
  // would otherwise become the set image for all accounts.
  const m = /^\/media\/sets\/([A-Za-z0-9-]{1,40})\.jpg$/.exec(u.pathname);
  return m?.[1] ?? null;
}
