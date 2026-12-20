// sharp computes outside the event loop.

import { log } from '../infra/log';
import { reportError, errorCode, errorMessage, withoutMissingFile } from '../infra/error';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { resolveWebPath } from '../infra/appPaths';
import sharp from 'sharp';
import { MAX_PIXELS, imageFilePresent, readableImage } from './imageGuard';
import { forgetThumb } from './images';

const THUMB_SIZE = 200;
/** The second WebP width: a tile of 200 CSS pixels on a 2x screen. */
const LARGE_SIZE = 400;

/** The WebP previews next to the fallback `_thumb.jpg`; the UI offers them in srcset. */
function previewVariants(thumbFs: string): { small: string; large: string } {
  const stem = thumbFs.replace(/_thumb\.jpg$/, '');
  return { small: `${stem}_thumb.webp`, large: `${stem}_thumb-${LARGE_SIZE}.webp` };
}

/** Transparent images become PNG under the same name (_thumb.jpg, which many places know): set on white
 * they appeared as a white area in dark mode. Delivered with the type from the first bytes. */
export async function previewType(file: string): Promise<'image/png' | 'image/jpeg'> {
  const header = Buffer.alloc(4);
  const fd = await openReading(file).catch(withoutMissingFile('preview:type', null));
  if (!fd) return 'image/jpeg';
  try {
    await fd.read(header, 0, 4, 0);
  } finally {
    await fd.close();
  }
  return header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : 'image/jpeg';
}

/** On a network mount (NFS) a file replaced on the server leaves a stale handle in the client's cache: the first
 * open fails with ESTALE, the second looks the name up afresh and succeeds. Node names it only by number. */
const ESTALE_LINUX = -116;
async function openReading(file: string): Promise<fs.promises.FileHandle> {
  try {
    return await fs.promises.open(file, 'r');
  } catch (e) {
    if (errorCode(e) !== 'ESTALE' && (e as { errno?: number }).errno !== ESTALE_LINUX) throw e;
    return fs.promises.open(file, 'r');
  }
}

const reportedUnreadable = new Set<string>();

/** Like previewType(), but null for a preview that cannot be served: missing, empty or unreadable.
 * A file of another owner with mode 0600 (written under a different UID) answered 500 on every
 * request; the caller falls back to the original instead. Reported once per file, not per tile. */
export async function usablePreviewType(file: string): Promise<'image/png' | 'image/jpeg' | null> {
  let fd: fs.promises.FileHandle | null = null;
  try {
    fd = await openReading(file);
    const header = Buffer.alloc(4);
    if ((await fd.read(header, 0, 4, 0)).bytesRead < 4) return null;
    return header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : 'image/jpeg';
  } catch (e) {
    if (errorCode(e) !== 'ENOENT' && !reportedUnreadable.has(file)) {
      if (reportedUnreadable.size >= 1000) reportedUnreadable.clear();
      reportedUnreadable.add(file);
      reportError('preview:unreadable', e);
    }
    return null;
  } finally {
    await fd?.close();
  }
}

type Decoded = { data: Buffer; raw: { width: number; height: number; channels: 4 }; opaque: boolean };

/** The source decoded ONCE, already fitted into `size`, as RGBA pixels: every output is cut from these.
 * The header check runs here, whoever calls; sharp's own pixel limit also refuses the formats the header
 * check does not know (WebP). */
async function decodeFitted(source: string, size: number): Promise<Decoded> {
  if (!(await readableImage(source))) throw new Error(`image over ${MAX_PIXELS} pixels or unreadable: ${source}`);
  const { data, info } = await sharp(source, { limitInputPixels: MAX_PIXELS })
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // An alpha channel alone means nothing (many PNGs are fully opaque); only real transparency counts.
  let opaque = true;
  for (let i = 3; i < data.length && opaque; i += 4) opaque = data[i] === 255;
  return { data, raw: { width: info.width, height: info.height, channels: 4 }, opaque };
}

const fromPixels = (d: Decoded, size: number) =>
  sharp(d.data, { raw: d.raw }).resize(size, size, { fit: 'inside', withoutEnlargement: true });

/** The fallback: PNG with real transparency, otherwise JPEG on white (an alpha channel would turn black). */
function writeFallback(d: Decoded, target: string, size: number) {
  const fitted = fromPixels(d, size);
  return (
    d.opaque ? fitted.flatten({ background: '#ffffff' }).jpeg({ quality: 80 }) : fitted.png({ compressionLevel: 9 })
  ).toFile(target);
}

function writeWebp(d: Decoded, target: string, size: number) {
  const fitted = fromPixels(d, size);
  return (d.opaque ? fitted.removeAlpha() : fitted).webp({ quality: 80 }).toFile(target);
}

/** One preview at most `size` per side, aspect ratio kept (the image proxy's cache). */
export async function writePreview(source: string, target: string, size: number): Promise<void> {
  await writeFallback(await decodeFitted(source, size), target, size);
}

/** Fallback (200 px JPEG/PNG) and the WebP previews at 200 and 400 px from one decode. A null target is
 * skipped (it exists already). */
async function writePreviews(source: string, targets: { fallback: string | null; small: string; large: string }) {
  const d = await decodeFitted(source, LARGE_SIZE);
  await Promise.all([
    targets.fallback ? writeFallback(d, targets.fallback, THUMB_SIZE) : null,
    writeWebp(d, targets.small, THUMB_SIZE),
    writeWebp(d, targets.large, LARGE_SIZE),
  ]);
}

export async function previewFrom(localPath: string) {
  if (!localPath) return null;

  // /images/… points to data/images/ (volume), not into the web root.
  const fsPath = resolveWebPath(localPath);
  if (!fsPath) return null;

  if (!(await imageFilePresent(fsPath))) return null;

  const ext = path.extname(fsPath);
  const thumbFs = fsPath.replace(ext, '_thumb.jpg');
  const thumbWeb = localPath.replace(ext, '_thumb.jpg');
  const variants = previewVariants(thumbFs);

  // An unreadable or empty preview is replaced: the rename below works over a foreign owner's file. A
  // preview from before the WebP variants gets them added, without touching the fallback.
  const fallbackThere = !!(await usablePreviewType(thumbFs));
  const variantsThere = (await imageFilePresent(variants.small)) && (await imageFilePresent(variants.large));
  if (fallbackThere && variantsThere) return thumbWeb;

  // Check dimensions before decoding: a small file with huge resolution
  // would paralyze the worker with a gigabyte bitmap.
  if (!(await readableImage(fsPath))) return null;

  try {
    // Write ATOMICALLY: a write to the final name is visible to parallel requests before it is finished.
    // The fallback goes last: its presence is what says "previews done".
    const tmp = (file: string) => `${file}.${process.pid}.${randomUUID()}.tmp${path.extname(file)}`;
    const fallback = fallbackThere ? null : tmp(thumbFs);
    const small = tmp(variants.small);
    const large = tmp(variants.large);
    await writePreviews(fsPath, { fallback, small, large });
    await fs.promises.rename(small, variants.small);
    await fs.promises.rename(large, variants.large);
    if (fallback) await fs.promises.rename(fallback, thumbFs);
    forgetThumb(thumbFs);
    return thumbWeb;
  } catch (e) {
    // Logged: a generator that keeps failing would otherwise only look like slow previews.
    log.error(`[thumb] preview failed for ${localPath}: ${errorMessage(e)}`);
    try {
      const stem = path.basename(thumbFs, '.jpg');
      const rest = (await fs.promises.readdir(path.dirname(fsPath))).filter(
        f => f.startsWith(stem) && /\.tmp\.(jpg|webp)$/.test(f),
      );
      await Promise.all(rest.map(r => fs.promises.unlink(path.join(path.dirname(fsPath), r))));
    } catch (e) {
      reportError('preview:leftovers', e);
    }
    return null;
  }
}
