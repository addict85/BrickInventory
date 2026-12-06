import { log } from '../infra/log';
import type { AppConfig } from '../infra/config';
import path from 'node:path';
import fs from 'node:fs';
import { FetchError } from '../infra/fetch';
import { withoutMissingFile } from '../infra/error';
import { IMAGE_HEADERS } from '../externalSources';
import type { ImagesContext } from './context';

/** What the image works need; it is created before the area's context (area.ts). */
export type ImageWorkerContext = Pick<ImagesContext, 'config' | 'externalSources'>;
import { SET_IMAGES_DIR } from '../infra/appPaths';
import { withVersion } from '../contract/setNumber';
import { proxyCachePathFor } from './images';

// Fetch set images from the CDN; here instead of in the router so that callers import properly.

// As in the image proxy; with 5 MB large set images would stay without a local file.
export const SET_IMG_MAX_BYTES = 20 * 1024 * 1024;

/** The same browser identifier as the image proxy: the CDN rejects an own one with 403,
 * and the image job would then pause endlessly. IMG_USER_AGENT stays as a way out. */
export function imageUserAgent(k: Pick<AppConfig, 'imageUserAgent'>): string {
  return k.imageUserAgent || String(IMAGE_HEADERS['User-Agent']);
}

/** Only Rebrickable images are stored by the proxy including preview under images/sets. */
export function rebrickableSetImage(setNumber: string): string {
  return `https://cdn.rebrickable.com/media/sets/${encodeURIComponent(withVersion(setNumber))}.jpg`;
}

/** If image and preview already lie in images/sets, the image job needs nothing more. */
export async function setImageComplete(setNumber: string): Promise<boolean> {
  const safe = setNumber.replace(/[^a-z0-9-]/gi, '_');
  const present = (file: string) =>
    fs.promises.access(path.join(SET_IMAGES_DIR, file)).then(
      () => true,
      () => false,
    );
  return (await present(`${safe}.jpg`)) && (await present(`${safe}_thumb.jpg`));
}

/** The add dialog already showed this image through the proxy, which keeps only complete images:
 * a second fetch would cost time, and the CDN refuses the server's own fetch where the proxy's
 * got through. @returns false without a usable copy */
async function fromProxyCache(url: string, localPath: string): Promise<boolean> {
  const cached = proxyCachePathFor(url);
  const st = cached ? await fs.promises.stat(cached).catch(withoutMissingFile('set-image:proxy-copy', null)) : null;
  if (!cached || !st?.isFile() || st.size < 100) return false;
  const part = `${localPath}.${process.pid}.teil`;
  await fs.promises.mkdir(SET_IMAGES_DIR, { recursive: true });
  await fs.promises.copyFile(cached, part);
  await fs.promises.rename(part, localPath);
  return true;
}

export async function downloadSetImage(
  k: ImageWorkerContext,
  url: string,
  setNumber: string,
  info?: { status?: number },
) {
  const userAgent = imageUserAgent(k.config);
  if (!url) return null;
  const safe = setNumber.replace(/[^a-z0-9-]/gi, '_');
  const localPath = path.join(SET_IMAGES_DIR, `${safe}.jpg`);
  const relPath = `/images/sets/${safe}.jpg`;
  if (
    await fs.promises.access(localPath).then(
      () => true,
      () => false,
    )
  )
    return relPath;
  if (await fromProxyCache(url, localPath)) return relPath;
  const buf = await k.externalSources.sources
    .fetchImage(url, {
      maxBytes: SET_IMG_MAX_BYTES,
      timeoutMs: 30_000,
      headers: { ...IMAGE_HEADERS, 'User-Agent': userAgent },
    })
    .then(
      r => {
        if (r.status === 200) return r.body;
        // "404" and "403 bot detection" require different measures; without
        // a real code it counts as temporary in src/images/imageDemandRun.ts.
        const notPresent = r.status === 404 || r.status === 410;
        (notPresent ? log.warn : log.error)(`[set-img] ${setNumber}: HTTP ${r.status} vom Bildserver: ${url}`);
        if (info && r.status) info.status = r.status;
        return null;
      },
      (e: unknown) => {
        if (e instanceof FetchError && e.reason === 'too-large')
          log.error(
            `[set-img] ${setNumber}: image larger than ${Math.round(SET_IMG_MAX_BYTES / 1024 / 1024)} MB — not stored locally: ${url}`,
          );
        else log.error(`[set-img] ${setNumber}: fetch failed (${e instanceof Error ? e.message : e}): ${url}`);
        return null;
      },
    );
  if (!buf) return null; // reason was already named above
  if (buf.length < 100) {
    // Too small for an image — almost always an error page.
    log.error(`[set-img] ${setNumber}: response too small (${buf.length} bytes) — not an image: ${url}`);
    return null;
  }
  // Finished first, then visible: the image proxy would otherwise deliver half a file.
  const part = `${localPath}.${process.pid}.teil`;
  // On a fresh installation the folder is still missing.
  await fs.promises.mkdir(SET_IMAGES_DIR, { recursive: true });
  await fs.promises.writeFile(part, buf);
  await fs.promises.rename(part, localPath);
  return relPath;
}
