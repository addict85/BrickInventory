import fs from 'node:fs';
import path from 'node:path';
import { processWide } from './processWide';

const G = processWide('appVersion', () => ({ v: null as string | null, release: null as string | null }));

/** version.json of the build; without a build (tsx) the file does not exist. */
function buildFile(): { version?: unknown; release?: unknown } {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'version.json'), 'utf8'));
  } catch (_) {
    return {};
  }
}

/** @param assigned APP_VERSION from k.config: a set value wins over version.json. */
export function appVersion(assigned: string | null): string {
  if (assigned) return assigned;
  if (G.v) return G.v;
  const v = buildFile().version;
  G.v = v ? String(v) : 'unknown';
  return G.v;
}

/** The semantic version (package.json at build time): what UPGRADE.md and compat.json count in.
 * Under tsx there is no version.json, so package.json two folders up is read directly. */
export function appRelease(): string {
  if (G.release) return G.release;
  let r = buildFile().release;
  if (!r) {
    try {
      r = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version;
    } catch (_) {
      r = null;
    }
  }
  G.release = r ? String(r) : 'unknown';
  return G.release;
}

/** One name towards every API, with the release: an operator of a remote service can tell
 * versions apart and reach the project, instead of guessing from three made-up names. */
export function apiUserAgent(): string {
  return `BrickInventory/${appRelease()}`;
}
