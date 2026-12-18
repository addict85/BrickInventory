/** Derived from the FILES, not from a number someone has to set:
 * a forgotten number made the browser show old files. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { processWide } from './processWide';

/** Without a deadline a dozen `stat` calls per page view; too long, and a deploy without
 * restart shows old addresses for minutes. */
const STAMP_TTL_MS = 30_000;

const Z = processWide('assetStamp', () => ({
  stamps: null as Map<string, string> | null,
  time: 0,
  hashes: new Map<string, { at: string; hash: string }>(),
}));

/** The content's hash, not its date: the address may only change with the bytes, because the static
 * route serves a versioned address as immutable for a year. Read again only when date or size change.
 * `null` instead of a placeholder: a missing file must not shake the addresses of the OTHER assets. */
function fileStamp(file: string): string | null {
  try {
    const st = fs.statSync(file);
    const at = `${st.mtimeMs}-${st.size}`;
    const known = Z.hashes.get(file);
    if (known?.at === at) return known.hash;
    const hash = createHash('sha256').update(fs.readFileSync(file)).digest('base64url').slice(0, 16);
    Z.hashes.set(file, { at, hash });
    return hash;
  } catch {
    return null;
  }
}

export function stampAssetsCached(html: string, root: string): string {
  // Elapsed time of a process cache, not a moment of the domain: monotonic, untouched by k.clock.
  const now = performance.now();
  if (Z.stamps === null || now - Z.time > STAMP_TTL_MS) {
    Z.stamps = new Map();
    Z.time = now;
  }
  const record = Z.stamps;
  return html.replace(
    /((?:href|src)=")(\/[^"?]+)\?v=[^"]*(")/g,
    (whole, header: string, filePath: string, tail: string) => {
      let stamp = record.get(filePath);
      if (stamp === undefined) {
        const clean = path.normalize(filePath).replace(/^(\.\.(\/|\\|$))+/, '');
        stamp = fileStamp(path.join(root, clean)) ?? '';
        record.set(filePath, stamp);
      }
      return stamp === '' ? whole : `${header}${filePath}?v=${stamp}${tail}`;
    },
  );
}
