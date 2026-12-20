/** The installed app's offline start (/sw.js): it keeps the signed-out start page, its stamped assets and
 * the app's chunks, and answers only a failed page navigation (with the kept start page) and those exact
 * asset addresses. API, share, images and files go past it, so no account data lands in its cache. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { startPageHtml } from './indexHtml';
import type { ProfileContext } from './context';
import { WEB_DIR } from '../infra/appPaths';
import { withoutMissingFile } from '../infra/error';

/** Everything the worker cached carries this prefix; a new version and the kill switch clear by it. */
const PREFIX = 'bim-shell-';

/** With SERVICE_WORKER=0: replaces an installed worker, empties its caches and unregisters it. */
const KILL = `// Switched off by the operator (SERVICE_WORKER=0): remove the offline start and its caches.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('${PREFIX}')).map(k => caches.delete(k))))
      .then(() => self.registration.unregister()),
  );
});
`;

/** The stamped addresses of a page (href/src with ?v=), the same ones its HTML loads. */
function shellAssets(html: string): string[] {
  return [...new Set([...html.matchAll(/(?:href|src)="(\/[^"?#]+\?v=[^"#]+)"/g)].map(m => m[1] ?? ''))]
    .filter(Boolean)
    .sort();
}

/** The app's chunks as the frontend build lists them (scripts/build-frontend.js writePrecache). */
async function appChunks(): Promise<string[]> {
  const text = await fs.promises
    .readFile(path.join(WEB_DIR, 'js', 'precache.json'), 'utf8')
    .catch(withoutMissingFile('sw:precache', '[]'));
  const list: unknown = JSON.parse(text);
  return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string' && c.startsWith('/js/')) : [];
}

/** The worker's text; its version follows the asset stamps and the chunks, so a deploy installs a new one. */
function serviceWorkerScript(signedOutPage: string, chunks: string[], enabled: boolean): string {
  if (!enabled) return KILL;
  const assets = [...shellAssets(signedOutPage), ...chunks];
  const version = createHash('sha256').update(signedOutPage).update(chunks.join()).digest('hex').slice(0, 16);
  return `// Offline start of BrickInventory, version ${version} (src/profile/serviceWorker.ts).
const CACHE = '${PREFIX}${version}';
const ASSETS = ${JSON.stringify(assets)};
const KNOWN = new Set(ASSETS);
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll([new Request('/', { credentials: 'omit', cache: 'no-store' }), ...ASSETS]))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('${PREFIX}') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  if (url.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    // Every page of the app starts from the same shell; the guest page and files have their own.
    if (/^\\/(share|api|data|images)(\\/|$)/.test(url.pathname)) return;
    e.respondWith(fetch(r).catch(() => caches.open(CACHE).then(c => c.match('/')).then(m => m || Response.error())));
    return;
  }
  if (!KNOWN.has(url.pathname + url.search)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(url.pathname + url.search)).then(m => m || fetch(r)));
});
`;
}

/** For GET /sw.js: built from the signed-out start page as the server renders it now. */
export async function serviceWorkerText(k: ProfileContext): Promise<string> {
  return serviceWorkerScript(await startPageHtml(k), await appChunks(), k.config.serviceWorker);
}
