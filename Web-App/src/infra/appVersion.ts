import fs from 'node:fs';
import path from 'node:path';
import { processWide } from './processWide';

const G = processWide('appVersion', () => ({ v: null as string | null }));

/** @param assigned APP_VERSION from k.config: a set value wins over version.json. */
export function appVersion(assigned: string | null): string {
  if (assigned) return assigned;
  if (G.v) return G.v;
  try {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'version.json'), 'utf8')).version;
    if (v) G.v = String(v);
  } catch (_) {
    /* without a build (tsx) the file does not exist */
  }
  G.v ||= 'unknown';
  return G.v;
}

/** The release number for the login page, or null: a commit hash (`git describe` without a tag, or a
 * build after a tag) means nothing to a user signing in and belongs on the "More" page only. */
export function releaseVersion(version: string): string | null {
  const m = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/.exec(version.trim());
  return m ? m[1]! : null;
}
