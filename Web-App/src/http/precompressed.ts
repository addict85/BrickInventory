import fs from 'node:fs';
import path from 'node:path';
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

/** Sends the `.br`/`.gz` that scripts/precompress.js wrote beside a static file, so the compression
 * middleware does not compress the same bundle on every request. Everything else falls through to
 * express.static. `maxAge` as there; the ETag is the compressed file's own, as it is another body. */
export function precompressed(root: string, maxAge: string) {
  const base = path.resolve(root);
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    // Brotli first whenever the client takes it: browsers list it last, but it is the smaller one.
    const wanted = req.acceptsEncodings('br') === 'br' ? 'br' : req.acceptsEncodings('gzip') === 'gzip' ? 'gzip' : null;
    if (!wanted) return next();
    let relative: string;
    try {
      relative = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    const file = path.join(base, path.normalize(relative));
    if (relative.includes('\0') || !file.startsWith(base + path.sep) || path.basename(file).startsWith('.'))
      return next();
    const suffix = ENCODINGS[wanted];
    if (!(await freshBeside(file, suffix))) return next();
    res.vary('Accept-Encoding');
    res.type(path.extname(file));
    res.sendFile(file + suffix, { maxAge, headers: { 'Content-Encoding': wanted } }, err => {
      if (err && !res.headersSent) next();
    });
  };
}
