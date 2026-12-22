import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

const ENCODINGS = { br: '.br', gzip: '.gz' } as const;

/** The compressed file only when it is at least as new as its source: a file changed after the
 * build (development) goes out uncompressed-then-compressed as before instead of stale. */
async function freshBeside(file: string, suffix: string): Promise<boolean> {
  try {
    const [source, packed] = await Promise.all([fs.promises.stat(file), fs.promises.stat(file + suffix)]);
    return source.isFile() && packed.isFile() && packed.mtimeMs >= source.mtimeMs;
  } catch {
    return false;
  }
}

/** An address that changes with the content: the page's `?v=<content hash>` (src/infra/assetStamp.ts; a
 * release number as `v` does not count) or a chunk whose name carries the build's hash. What sits under it never changes, so the browser keeps it a
 * year without asking again; a new build gets a new address. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
const CONTENT_STAMP = /^[\w-]{16}$/;
function versionedAsset(req: Request): boolean {
  return CONTENT_STAMP.test(String(req.query.v ?? '')) || req.path.startsWith('/js/chunks/');
}

/** Brotli first whenever the client takes it: browsers list it last, but it is the smaller one. */
function wantedEncoding(req: Request): keyof typeof ENCODINGS | null {
  if (req.acceptsEncodings('br') === 'br') return 'br';
  return req.acceptsEncodings('gzip') === 'gzip' ? 'gzip' : null;
}

/** The file under `base` the path names; null for a malformed path, one outside it or a dot file. */
function staticFile(base: string, urlPath: string): string | null {
  let relative: string;
  try {
    relative = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const file = path.join(base, path.normalize(relative));
  if (relative.includes('\0') || !file.startsWith(base + path.sep) || path.basename(file).startsWith('.')) return null;
  return file;
}

/** Sends the `.br`/`.gz` that scripts/precompress.js wrote beside a static file, so the compression
 * middleware does not compress the same bundle on every request. Everything else falls through to
 * express.static. `maxAge` as there; the ETag is the compressed file's own, as it is another body. */
export function precompressed(root: string, maxAge: string) {
  const base = path.resolve(root);
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const wanted = wantedEncoding(req);
    if (!wanted) return next();
    const file = staticFile(base, req.path);
    if (!file) return next();
    const suffix = ENCODINGS[wanted];
    if (!(await freshBeside(file, suffix))) return next();
    res.vary('Accept-Encoding');
    res.type(path.extname(file));
    const headers = versionedAsset(req)
      ? { 'Content-Encoding': wanted, 'Cache-Control': IMMUTABLE }
      : { 'Content-Encoding': wanted };
    res.sendFile(file + suffix, { maxAge, headers }, err => {
      if (err && !res.headersSent) next();
    });
  };
}

/** The static files of `root`: precompressed first, then as they are. A versioned address is immutable;
 * index.html no-cache, so a deploy applies at the next visit (`/` itself goes through the renderer). */
export function staticAssets(root: string, maxAge: string) {
  return [
    precompressed(root, maxAge),
    express.static(root, {
      index: false,
      maxAge,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        else if (versionedAsset(res.req)) res.setHeader('Cache-Control', IMMUTABLE);
      },
    }),
  ];
}
