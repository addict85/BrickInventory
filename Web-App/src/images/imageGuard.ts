/** A small image with huge dimensions is a decompression bomb; the header tells before any
 * decoder allocates the bitmap. */
import { log } from '../infra/log';
import { reportError } from '../infra/error';
import fs from 'node:fs';

/** Upper bound in pixels (width × height). 40 MP ≈ 160 MB bitmap. */
export const MAX_PIXELS = 40_000_000;

const HEADER_BYTES = 65536;
/** Fewer bytes cannot hold an image header: an aborted download, never a picture. */
const MIN_IMAGE_BYTES = 10;

/** Present means usable: an empty file left by an aborted download counts as missing, so the
 * caller fetches the image again instead of serving or keeping the empty file. */
export async function imageFilePresent(filePath: string): Promise<boolean> {
  try {
    const st = await fs.promises.stat(filePath);
    return st.isFile() && st.size >= MIN_IMAGE_BYTES;
  } catch {
    return false;
  }
}

/** Markers without a length: start of image, TEM and the restart markers. */
const standalone = (marker: number) => marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
/** SOF markers 0xFFC0–0xFFCF without C4/C8/CC, which mean something else. */
const isSof = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** JPEG: the dimensions are in the SOF marker; along the segment lengths up to there. */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let off = 2;
  while (off + 9 < buf.length) {
    if (buf[off] !== 0xff) {
      off++; // skip fill bytes
      continue;
    }
    // The loop condition secures the access; 0x00 is not a valid marker
    // and changes nothing in the flow.
    const marker = buf[off + 1] ?? 0x00;
    if (standalone(marker)) {
      off += 2;
      continue;
    }
    const len = buf.readUInt16BE(off + 2);
    if (isSof(marker)) return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
    if (len < 2) break; // broken header
    off += 2 + len;
  }
  return null;
}

/** Without decoding the image data — that is exactly what is to be prevented. */
export function imageSize(buf: Buffer) {
  // PNG: width/height as 32-bit big-endian at offset 16 and 20.
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF: then width/height as 16-bit little-endian.
  if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) return jpegSize(buf);
  return null;
}

/** @returns false if the image is too large */
export async function readableImage(filePath: string) {
  let fh: fs.promises.FileHandle | undefined;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEADER_BYTES, 0);
    // An empty or truncated file is not an image: otherwise the fallback
    // "unknown format" would let it through.
    if (bytesRead < MIN_IMAGE_BYTES) {
      log.warn(`[image-guard] ${bytesRead} bytes read — not an image file: ${filePath}`);
      return false;
    }
    const dim = imageSize(buf.subarray(0, bytesRead));
    // Unknown format: let it through. sharp's own pixel limit refuses a bomb in it, and
    // it throws on everything it cannot decode — the harmless outcome.
    if (!dim) return true;
    if (!dim.width || !dim.height) return true;
    const pixels = dim.width * dim.height;
    if (pixels > MAX_PIXELS) {
      log.error(
        `[image-guard] rejected: ${dim.width}×${dim.height} = ${Math.round(pixels / 1e6)} MP > ${MAX_PIXELS / 1e6} MP — ${filePath}`,
      );
      return false;
    }
    return true;
  } catch (_) {
    return false; // not readable → do not decode
  } finally {
    await fh?.close().catch(e => reportError('image-watch:close', e));
  }
}
