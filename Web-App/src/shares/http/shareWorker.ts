/** The guest page's offline start (/share-sw.js): a reload without a network shows the page's own card "Server nicht
 * erreichbar", which retries by itself, instead of the browser's error page. A worker of its own, because /sw.js
 * would load the whole app onto a guest's device. It keeps only the empty page and its files: never the share's
 * data, a token or a code. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WEB_DIR } from '../../infra/appPaths';
import { stampedAssets } from '../../infra/assetStamp';
import { withoutMissingFile } from '../../infra/error';
import { sharePageHtml } from './sharePage';

/** Every cache of this worker; a new version and the kill switch clear by it. */
const PREFIX = 'bim-share-';

/** Both versions drop what an older one kept; `but` names the cache that stays. @param but an expression */
const dropCaches = (but: string) =>
  `caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('${PREFIX}') && k !== ${but}).map(k => caches.delete(k))))`;

/** With SERVICE_WORKER=0: replaces an installed worker, empties its caches and unregisters it. */
const KILL = `// Switched off by the operator (SERVICE_WORKER=0).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(${dropCaches('null')}.then(() => self.registration.unregister())));
`;

/** The chunks the page imports at its start (scripts/frontend-delivery.js). */
async function startChunks(): Promise<string[]> {
  const file = path.join(WEB_DIR, 'js', 'share-precache.json');
  const text = await fs.promises.readFile(file, 'utf8').catch(withoutMissingFile('share-sw:precache', '[]'));
  return z.array(z.string().startsWith('/js/')).parse(JSON.parse(text));
}

/** For GET /share-sw.js; its version follows the page and its files, so a deploy installs a new one. */
export async function shareWorkerText(enabled: boolean): Promise<string> {
  if (!enabled) return KILL;
  const page = await sharePageHtml(true);
  const assets = [...stampedAssets(page), ...(await startChunks())];
  const version = createHash('sha256').update(page).update(assets.join()).digest('hex').slice(0, 16);
  return `// Offline start of the guest page, version ${version} (src/shares/http/shareWorker.ts).
const CACHE = '${PREFIX}${version}';
const ASSETS = ${JSON.stringify(assets)};
const KNOWN = new Set(ASSETS);
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll([new Request('/share', { credentials: 'omit', cache: 'no-store' }), ...ASSETS]))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', e => e.waitUntil(${dropCaches('CACHE')}.then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request;
  const url = new URL(r.url);
  if (r.method !== 'GET' || url.origin !== self.location.origin) return;
  const kept = address => caches.open(CACHE).then(c => c.match(address));
  if (r.mode === 'navigate') {
    if (url.pathname === '/share') e.respondWith(fetch(r).catch(() => kept('/share').then(m => m || Response.error())));
    return;
  }
  const address = url.pathname + url.search;
  if (KNOWN.has(address)) e.respondWith(kept(address).then(m => m || fetch(r)));
});
`;
}
