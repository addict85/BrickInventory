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
  G.v ||= 'unbekannt';
  return G.v;
}
