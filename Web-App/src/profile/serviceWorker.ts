/** The installed app's offline start (/sw.js): it keeps the signed-out start page, its stamped assets and
 * the app's chunks, and answers a failed page navigation with the kept start page. The collection's list
 * routes go network-first into a data cache, so the last seen lists stay readable offline; the page drops
 * that cache whenever a session starts or ends (public/js/generic/offline-data.js). Everything else of the
 * API (tokens, vouchers, settings, accounts), shares, images and files goes past it. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { startPageHtml } from './indexHtml';
import type { Language } from '../infra/errorTexts';
import type { ProfileContext } from './context';
import { WEB_DIR } from '../infra/appPaths';
import { withoutMissingFile } from '../infra/error';

/** Everything the worker cached carries this prefix; a new version and the kill switch clear by it. */
const PREFIX = 'bim-shell-';
/** The kept lists; not versioned, a deploy keeps them. The same name as in public/js/generic/offline-data.js. */
const DATA_CACHE = 'bim-data';
/** The read-only lists of the collection. An allowlist on purpose: a route with a secret, a token or a
 * voucher code can never land in the cache by being added later. */
const OFFLINE_LISTS =
  /^\/api\/v2\/(sets|parts|minifigs|wanted|stats|storage|storage\/locations|sets\/household-members|parts\/(manual|colors|categories|stats)|minifigs\/(manual|stats)|finance\/(overview|valuation|curve|parts-valuation|minifigs-valuation))$/;

/** With SERVICE_WORKER=0: replaces an installed worker, empties its caches and unregisters it. */
const KILL = `// Switched off by the operator (SERVICE_WORKER=0): remove the offline start and its caches.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('${PREFIX}') || k === '${DATA_CACHE}').map(k => caches.delete(k))))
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
const DATA = '${DATA_CACHE}';
const LISTS = ${OFFLINE_LISTS.toString()};
const ASSETS = ${JSON.stringify(assets)};
const KNOWN = new Set(ASSETS);
// Bumped when the page drops the data: an answer that left before is not stored after it.
let generation = 0;
self.addEventListener('message', e => {
  if (e.data?.type !== 'bim-clear-data') return;
  generation++;
  e.waitUntil(caches.delete(DATA));
});
/** Network first; a stored copy only when the network fails, marked so the page shows itself offline. */
function listFirstFromNetwork(r) {
  const started = generation;
  return fetch(r).then(
    res => {
      const kind = res.headers.get('content-type') || '';
      const store = /no-store/.test(res.headers.get('cache-control') || '');
      if (res.ok && kind.includes('application/json') && !store && started === generation) {
        const copy = res.clone();
        caches.open(DATA).then(c => (started === generation ? c.put(r, copy) : undefined));
      }
      return res;
    },
    () =>
      caches.open(DATA).then(c => c.match(r, { ignoreVary: true })).then(m => {
        if (!m) return Response.error();
        const headers = new Headers(m.headers);
        headers.set('X-Offline-Copy', '1');
        return new Response(m.body, { status: m.status, statusText: m.statusText, headers });
      }),
  );
}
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
  if (LISTS.test(url.pathname)) {
    // Only the page's own cookie session: a request with a bearer token (another client) goes past.
    if (r.headers.has('authorization')) return;
    e.respondWith(listFirstFromNetwork(r));
    return;
  }
  if (!KNOWN.has(url.pathname + url.search)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(url.pathname + url.search)).then(m => m || fetch(r)));
});
`;
}

/** For GET /sw.js: built from the signed-out start page as the server renders it now for a browser of this
 * language, because the worker fetches and keeps that page with the same Accept-Language. */
export async function serviceWorkerText(k: ProfileContext, requested: Language): Promise<string> {
  return serviceWorkerScript(await startPageHtml(k, undefined, requested), await appChunks(), k.config.serviceWorker);
}
