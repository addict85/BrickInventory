/** Paths in one place: __dirname points to a different location from dist/ than
 * from the sources. */
import path from 'node:path';
import fs from 'node:fs';
import { config } from './config';
import { processWide } from './processWide';

function findRoot(): string {
  const root = config().appRoot;
  if (root) return path.resolve(root);
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Fallback: two levels above this file (src/infra/ → root).
  return path.resolve(__dirname, '..', '..');
}

export const APP_ROOT = findRoot();

/** Mounted volume: images, uploads, instructions, caches. */
export const DATA_DIR = path.join(APP_ROOT, 'data');

/** The web root the frontend build writes (scripts/build-frontend.js): copies of public/ plus pages and
 * bundles. Built output stays out of the source tree, and the image takes only dist/. */
export const WEB_DIR = path.join(APP_ROOT, 'dist', 'public');

/** In the volume, not in the web root: the image is read-only and gets replaced on
 * update. */
export const IMAGES_DIR = path.join(DATA_DIR, 'images');

// Images separated by kind.
export const SET_IMAGES_DIR = path.join(IMAGES_DIR, 'sets');
export const PART_IMAGES_DIR = path.join(IMAGES_DIR, 'parts');
export const MINIFIG_IMAGES_DIR = path.join(IMAGES_DIR, 'minifigs');

// Shared instructions; own ones in uploads/.
export const INSTRUCTIONS_DIR = path.join(DATA_DIR, 'instructions');
export const PDF_JOB_DIR = path.join(DATA_DIR, 'pdf-jobs');
/** The first admin's start password: beside the data key, outside every backup of data/. */
export const START_PASSWORD_DIR = path.join(APP_ROOT, 'keys', 'start-password');
/** Data exports between their transaction and the download; the backup leaves it out. */
export const EXPORT_TMP_DIR = path.join(DATA_DIR, 'export-tmp');
/** The image proxy's copies of CDN images; not served directly. */
export const IMG_PROXY_CACHE_DIR = path.join(DATA_DIR, 'img_proxy_cache');

/** Created once per process instead of a mkdir on every write; a failed attempt is forgotten so the next
 * caller tries again (a volume mounted late). */
export function dirReady(dir: string): Promise<void> {
  const made = processWide('dataDirs', () => new Map<string, Promise<void>>());
  let ready = made.get(dir);
  if (!ready) {
    ready = fs.promises.mkdir(dir, { recursive: true }).then(
      () => undefined,
      (e: unknown) => {
        made.delete(dir);
        throw e;
      },
    );
    made.set(dir, ready);
  }
  return ready;
}

/** At process start: the folders request and job paths write into. */
export async function createDataDirs(): Promise<void> {
  await Promise.all(
    [SET_IMAGES_DIR, PART_IMAGES_DIR, MINIFIG_IMAGES_DIR, INSTRUCTIONS_DIR, PDF_JOB_DIR, IMG_PROXY_CACHE_DIR].map(
      dirReady,
    ),
  );
}

/** Whether the path exists, without blocking the event loop. */
export function fileExists(file: string): Promise<boolean> {
  return fs.promises.access(file).then(
    () => true,
    () => false,
  );
}

/** null for everything else — the caller decides what that means. */
export function resolveWebPath(address: string): string | null {
  // An image address may carry its content stamp (`?v=`); the file has no such part.
  const webPath = address.split('?')[0] ?? '';
  if (!webPath) return null;
  if (webPath.startsWith('/data/')) return path.join(APP_ROOT, webPath.slice(1));
  if (webPath.startsWith('/images/')) return path.join(IMAGES_DIR, webPath.slice('/images/'.length));
  return null;
}
