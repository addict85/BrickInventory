// Both path prefixes, one existence cache.

import fs from 'node:fs';
import crypto from 'node:crypto';
import { APP_ROOT, IMAGES_DIR, IMG_PROXY_CACHE_DIR } from '../infra/appPaths';
import path from 'node:path';
import { Cache } from '../infra/cache';
import { imageFilePresent } from './imageGuard';
import { ALLOWED_IMAGE_HOSTS, hostAllowed } from '../infra/externalAddresses';
import { onceDecoded } from '../infra/validate';

// Negative hits are rechecked after 10 min so that freshly created ones appear.
const NEGATIVE_MS = 10 * 60 * 1000;
// Process caches of the disk: their deadlines are elapsed time, not a moment of k.clock.
const ELAPSED = { ms: Number.POSITIVE_INFINITY, now: () => performance.now() };
/** A preview's content stamp (its mtime), or false when it is missing. A stamp is checked again after
 * 10 min too: a replaced preview must not keep the old address, which browsers hold as immutable. */
const _thumbCache = new Cache<string, string | false>(20000, ELAPSED);

/** The stamp of a file's content in image addresses (`?v=`); the delivery compares it with the file. */
export const imageStamp = (mtimeMs: number) => Math.floor(mtimeMs).toString(36);

function thumbOf(localPath: string): { thumbPath: string; thumbFs: string } | null {
  const ext = path.extname(localPath);
  const thumbPath = localPath.replace(ext, '_thumb.jpg');
  if (thumbPath.startsWith('/data/')) return { thumbPath, thumbFs: path.join(APP_ROOT, thumbPath.slice(1)) };
  if (thumbPath.startsWith('/images/'))
    return { thumbPath, thumbFs: path.join(IMAGES_DIR, thumbPath.slice('/images/'.length)) };
  return null;
}

const rememberThumb = (thumbFs: string, stamp: string | false) => _thumbCache.set(thumbFs, stamp, NEGATIVE_MS);

/** After a preview was written: the next list hands out its new stamp at once. */
export function forgetThumb(thumbFs: string): void {
  _thumbCache.remove(thumbFs);
}

/** Checks the previews of a whole list at once without blocking the event loop; resolveImageLocal()
 * then answers each row from the cache. */
export async function preloadImageLocals(localPaths: Iterable<string | null | undefined>): Promise<void> {
  const open = new Set<string>();
  for (const p of localPaths) {
    const t = p ? thumbOf(p) : null;
    if (t && _thumbCache.get(t.thumbFs) === undefined) open.add(t.thumbFs);
  }
  await Promise.all(
    [...open].map(f =>
      fs.promises.stat(f).then(
        st => rememberThumb(f, imageStamp(st.mtimeMs)),
        () => rememberThumb(f, false),
      ),
    ),
  );
}

export function resolveImageLocal<T extends string | null | undefined>(localPath: T): string | T {
  if (!localPath) return localPath;
  const t = thumbOf(localPath);
  if (!t) return localPath;

  const hit = _thumbCache.get(t.thumbFs);
  // Only /images/ is delivered by deliverImage(), which answers a matching stamp as immutable.
  if (hit !== undefined)
    return hit ? (t.thumbPath.startsWith('/images/') ? `${t.thumbPath}?v=${hit}` : t.thumbPath) : localPath;

  // Callers check ahead with preloadImageLocals(). A row that slipped past gets the original, which
  // always works, and the check runs beside the request instead of blocking the event loop.
  void preloadImageLocals([localPath]);
  return localPath;
}

export const IMG_PROXY_PATH = '/api/v2/img-proxy';

/** Every CDN the proxy may fetch from goes through it (Brickset too, for sets Rebrickable has
 * no image of): clients never load a foreign host directly. */
export function proxyImageUrl(url: string | null | undefined) {
  if (!url) return null;
  if (url.startsWith('/')) return url;
  if (hostAllowed(url, ALLOWED_IMAGE_HOSTS)) return `${IMG_PROXY_PATH}?url=${encodeURIComponent(url)}`;
  return url;
}

// For callers without a stored image_local column (catalog), which would
// otherwise recheck existence on every request.
const _existsCache = new Cache<string, boolean>(20000, ELAPSED);

/** Returns the preview-preferred path on a hit, otherwise null.
 * @param publicRelPath e.g. "/images/sets/10283-1.jpg" */
export async function imageIfPresent(publicRelPath: string) {
  const hit = _existsCache.get(publicRelPath);
  if (hit === undefined) {
    const fsPath = publicRelPath.startsWith('/images/')
      ? path.join(IMAGES_DIR, publicRelPath.slice('/images/'.length))
      : path.join(APP_ROOT, publicRelPath.replace(/^\//, ''));
    const exists = await imageFilePresent(fsPath);
    _existsCache.set(publicRelPath, exists, exists ? undefined : NEGATIVE_MS);
    if (!exists) return null;
  } else if (!hit) return null;
  await preloadImageLocals([publicRelPath]);
  return resolveImageLocal(publicRelPath);
}

/** These CDNs deliver the same image without the query part; it only holds a
 * timestamp. With it in the key every variant would create a new file.
 * www.bricklink.com needs it (getPic.asp?…), there it is only sorted. */
const WITHOUT_REQUEST_PART = ['cdn.rebrickable.com', 'images.brickset.com', 'img.bricklink.com'];

/** The address the proxy fetches and stores by; null if unreadable.
 * @internal only tests read it */
export function proxyAddress(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  u.hash = '';
  if (WITHOUT_REQUEST_PART.some(h => u.hostname === h || u.hostname.endsWith('.' + h))) u.search = '';
  else u.searchParams.sort();
  return u.href;
}

// SHA-256 like every other hash here: the key is no secret, but one algorithm keeps scanners and reviewers quiet.
export function proxyCacheKey(url: string): string {
  return crypto
    .createHash('sha256')
    .update(proxyAddress(url) ?? url)
    .digest('hex');
}

// The proxy cache's storage rule in one place, also for the image diagnostics.
export function proxyCachePathFor(url: string): string | null {
  if (!url) return null;
  return path.join(IMG_PROXY_CACHE_DIR, proxyCacheKey(url));
}

/** The address from ?url=, or the status with which it is rejected. */
export function proxyTarget(raw: string): string | number {
  let url = raw;
  if (!url?.startsWith('https://')) return 400;
  // Rebrickable sometimes delivers pre-encoded addresses — decode once.
  const decoded = onceDecoded(url);
  if (decoded.startsWith('https://')) url = decoded;
  // Only known image CDNs; an unreadable address is 403 as well.
  if (!hostAllowed(url, ALLOWED_IMAGE_HOSTS)) return 403;
  return proxyAddress(url) ?? url;
}

/** What a guest's image grant goes by (src/shares/imageGrants.ts): the proxy's own normalisation, from a
 * CDN address or a proxy path as responses carry them, so a response and the later fetch meet on one
 * key. Null for anything the proxy would not fetch. */
export function imageGrantKey(value: string): string | null {
  const raw = value.startsWith(`${IMG_PROXY_PATH}?`)
    ? (new URLSearchParams(value.slice(IMG_PROXY_PATH.length + 1)).get('url') ?? '')
    : value;
  const target = proxyTarget(raw);
  return typeof target === 'string' ? proxyCacheKey(target) : null;
}
