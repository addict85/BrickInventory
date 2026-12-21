/** ONE logged-in route for all images under /images/: own uploads must not
 * go out without login, a foreign set image answers like a missing one. */
import type { Request, Response } from 'express';
import { imageUser } from './imageUser';
import { safeDataPath } from '../../infra/dataPath';
import { errorText, responseLanguage } from '../../infra/errorTexts';
import { pathSegments } from '../../http/httpResponse';
import { fileMissing, responseOnFileError, sendFile } from '../../http/serveFile';
import { countProxyError } from '../imgProxyStats';
import { imageReleased } from '../imageScope';
import { previewFrom, usablePreviewType } from '../thumbs';
import { imageFilePresent } from '../imageGuard';
import { withoutMissingFile } from '../../infra/error';
import fs from 'node:fs';
import { IMG_PROXY_PATH, imageStamp } from '../images';
import type { ImageServices } from './imageProxy';

/** At most this many previews are rebuilt on the side at a time: a table of hundreds of rows
 * would otherwise queue hundreds of sharp jobs in the thread pool that file reads also need.
 * One left out is rebuilt on its next request; the original goes out meanwhile. */
const REBUILDS_AT_ONCE = 2;
const rebuilding = new Set<string>();
/** A folder the server may not write (NFS with another owner) fails every time: once per
 * process is enough for the log, the original still goes out. */
const notRebuildable = new Set<string>();

function rebuildPreview(originalWeb: string): void {
  if (rebuilding.has(originalWeb) || notRebuildable.has(originalWeb) || rebuilding.size >= REBUILDS_AT_ONCE) return;
  rebuilding.add(originalWeb);
  void previewFrom(originalWeb)
    .then(made => {
      if (made || notRebuildable.size >= 1000) return;
      notRebuildable.add(originalWeb);
    })
    .catch(e => countProxyError('images:preview', e))
    .finally(() => rebuilding.delete(originalWeb));
}

/** Endings an original may have; a WebP preview names only the stem. */
const ORIGINAL_ENDINGS = ['.jpg', '.png', '.jpeg', '.webp', '.gif'];

/** A WebP preview that does not exist yet (made before the variants, or not yet built): the browser asked
 * for it from srcset and cannot fall back to src by itself, so it is sent to the JPEG/PNG preview, and the
 * variants are built from the original on the side. */
async function webpVariantMissing(res: Response, segments: string[], stem: string): Promise<void> {
  const dir = segments.slice(0, -1);
  for (const ending of ORIGINAL_ENDINGS) {
    const original = safeDataPath('images', [...dir, stem + ending]);
    if (original && (await imageFilePresent(original))) {
      rebuildPreview('/images/' + [...dir, stem + ending].join('/'));
      break;
    }
  }
  res.redirect(302, '/images/' + [...dir, `${stem}_thumb.jpg`].map(encodeURIComponent).join('/'));
}

/** private: the response depends on a login. max-age=0 so that a replaced image applies immediately. */
const REVALIDATE = 'private, max-age=0';
/** An address with the file's current stamp names exactly this content: a replaced file gets a new one. */
const IMMUTABLE = 'private, max-age=31536000, immutable';

/** Does `?v=` name the file's current content? The WebP variants carry the stamp of their JPEG preview,
 * which the list hands out (resolveImageLocal), so they are compared with it. */
async function stampMatches(req: Request, filePath: string): Promise<boolean> {
  const v = req.query.v;
  if (typeof v !== 'string' || !v) return false;
  const source = filePath.replace(/_thumb(?:-\d+)?\.webp$/, '_thumb.jpg');
  const st = await fs.promises.stat(source).catch(withoutMissingFile('images:stamp', null));
  return !!st && imageStamp(st.mtimeMs) === v;
}

/** Sends the file; calls `unusable` instead of answering when it is missing or cannot be read
 * (send() reports a read error such as EACCES as 500). An error with its own number (416) stays. */
function sendOr(res: Response, filePath: string, unusable: () => Promise<unknown>): void {
  sendFile(res, filePath, async err => {
    if (!err || res.headersSent) return;
    const status = (err as { status?: number }).status;
    if (status && status !== 404 && status !== 500) return responseOnFileError(res, err);
    // The type of the preview must not travel along with the substitute, nor a year of caching.
    res.removeHeader('Content-Type');
    res.setHeader('Cache-Control', REVALIDATE);
    await unusable();
  });
}

/** If the preview cannot be served, the original goes out and the preview is rebuilt on the side;
 * if that failed on capture, there would otherwise be no second chance. */
async function originalInsteadOfPreview(
  res: Response,
  segments: string[],
  next: () => Promise<unknown>,
): Promise<boolean> {
  const rawPath = segments.join('/');
  if (!/_thumb(\.[^.]+)$/.test(rawPath)) return false;
  const originalSegs = rawPath
    .replace(/_thumb(\.[^.]+)$/, '$1')
    .split('/')
    .filter(Boolean);
  const originalPath = safeDataPath('images', originalSegs);
  // An empty original would go out as a broken image; via the proxy it is fetched again.
  if (!originalPath || !(await imageFilePresent(originalPath))) return false;
  const originalWeb = '/images/' + originalSegs.join('/');
  sendOr(res, originalPath, next);
  res.once('finish', () => {
    if (res.statusCode === 200) rebuildPreview(originalWeb);
  });
  return true;
}

export async function deliverImage(d: ImageServices, req: Request, res: Response) {
  const imgUserId = imageUser(req, res);
  if (!imgUserId)
    return res
      .status(401)
      .type('text/plain')
      .send(errorText('not_signed_in', responseLanguage(req)));
  const segments = pathSegments(req, 'path');
  const filePath = safeDataPath('images', segments);
  if (!filePath || !(await imageReleased(imgUserId, segments))) return fileMissing(res);
  res.setHeader('Cache-Control', REVALIDATE);
  // If the file is missing, via the image proxy to the CDN address: heals without cleanup in the DB.
  const viaCdn = async () => {
    const cdn = await d.images.cdnForMissingImage('/images/' + segments.join('/'));
    if (res.headersSent) return;
    if (cdn) return res.redirect(302, IMG_PROXY_PATH + '?url=' + encodeURIComponent(cdn));
    fileMissing(res);
  };
  const webpStem = /^(.+)_thumb(?:-\d+)?\.webp$/.exec(segments.at(-1) ?? '')?.[1];
  if (webpStem && !(await imageFilePresent(filePath))) {
    await webpVariantMissing(res, segments, webpStem);
    return;
  }
  if (/_thumb\.jpg$/.test(filePath)) {
    const type = await usablePreviewType(filePath);
    if (!type) return (await originalInsteadOfPreview(res, segments, viaCdn)) || viaCdn();
    res.type(type);
  }
  if (!/_thumb\.jpg$/.test(filePath) && !(await imageFilePresent(filePath))) return viaCdn();
  // Only on a file that goes out: a redirect held for a year would outlive the missing preview.
  if (await stampMatches(req, filePath)) res.setHeader('Cache-Control', IMMUTABLE);
  sendOr(res, filePath, async () => {
    if (!(await originalInsteadOfPreview(res, segments, viaCdn))) await viaCdn();
  });
}
