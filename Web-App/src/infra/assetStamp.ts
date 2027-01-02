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
  let fd: number | undefined;
  try {
    // Date, size and bytes from one open file: a deploy replacing it in between cannot pair new bytes with an old date.
    fd = fs.openSync(file, 'r');
    const st = fs.fstatSync(fd);
    const at = `${st.mtimeMs}-${st.size}`;
    const known = Z.hashes.get(file);
    if (known?.at === at) return known.hash;
    const hash = createHash('sha256').update(fs.readFileSync(fd)).digest('base64url').slice(0, 16);
    Z.hashes.set(file, { at, hash });
    return hash;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** The stamped addresses of a page (href/src with ?v=), the same ones its HTML loads. */
export function stampedAssets(html: string): string[] {
  return [...new Set([...html.matchAll(/(?:href|src)="(\/[^"?#]+\?v=[^"#]+)"/g)].map(m => m[1] ?? ''))]
    .filter(Boolean)
    .sort();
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
