// Where the owner's reads go for a share's guest: one table from the owner's GET paths to the guest
// routes (/v2/share/…, src/shares). Whatever is not in it, and every write, never leaves the page
// (generic/api-raw.js): the owner's routes stay closed to guests, and their side effects with them.
import { setGuestRoutes } from '../core/share-mode.js';

/** The filters a guest route reads; scope and storage location are the owner's and stay home. */
const DROP = ['accounts', 'storage'];

/** @param {string} query */
function guestQuery(query) {
  const q = new URLSearchParams(query);
  for (const k of DROP) q.delete(k);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * Owner path (without query) → guest path; `adapt` brings the answer into the owner's shape, `local`
 * answers on the page. A read without a line here is refused like a write.
 * @type {[RegExp, (m: RegExpExecArray) => string | null, { adapt?: (b: any) => any, local?: object }?][]}
 */
const ROUTES = [
  [/^\/v2\/sets$/, () => '/v2/share/sets'],
  [/^\/v2\/stats$/, () => '/v2/share/stats'],
  // The household's accounts: a guest belongs to none, and the detail then shows one quantity.
  [/^\/v2\/sets\/household-members$/, () => null, { local: { members: [] } }],
  [/^\/v2\/sets\/([^/]+)$/, m => `/v2/share/sets/${m[1]}`],
  [/^\/v2\/sets\/([^/]+)\/acquisitions$/, m => `/v2/share/sets/${m[1]}/acquisitions`],
  [/^\/v2\/sets\/([^/]+)\/price-history$/, m => `/v2/share/sets/${m[1]}/price-history`],
  [/^\/v2\/parts$/, () => '/v2/share/parts'],
  [/^\/v2\/parts\/stats$/, () => '/v2/share/parts/stats'],
  [/^\/v2\/parts\/colors$/, () => '/v2/share/parts/colors'],
  [/^\/v2\/parts\/categories$/, () => '/v2/share/parts/categories'],
  [/^\/v2\/parts\/manual$/, () => '/v2/share/parts/manual'],
  [/^\/v2\/parts\/([^/]+)\/([^/]+)\/sets$/, m => `/v2/share/parts/${m[1]}/${m[2]}`],
  [/^\/v2\/minifigs$/, () => '/v2/share/minifigs'],
  [/^\/v2\/minifigs\/stats$/, () => '/v2/share/minifigs/stats'],
  [/^\/v2\/minifigs\/manual$/, () => '/v2/share/minifigs/manual'],
  [/^\/v2\/minifigs\/([^/]+)\/sets$/, m => `/v2/share/minifigs/${m[1]}`],
  // The guest's wanted list names its rows `items` for the released app; the owner's code reads `item`.
  [/^\/v2\/wanted$/, () => '/v2/share/wanted', { adapt: b => ({ ...b, item: b.items }) }],
  [/^\/v2\/finance\/valuation$/, () => '/v2/share/finances/sets'],
  [/^\/v2\/finance\/parts-valuation$/, () => '/v2/share/finances/parts'],
  [/^\/v2\/finance\/minifigs-valuation$/, () => '/v2/share/finances/minifigs'],
  [/^\/v2\/finance\/overview$/, () => '/v2/share/finances/overview'],
];

/** @type {import('../core/share-mode.js').GuestRoute} */
function guestRouteOf(method, path) {
  const [bare = '', query = ''] = path.split('?');
  if (bare.startsWith('/v2/share/')) return { path };
  if (method !== 'GET') return null;
  for (const [pattern, to, how = {}] of ROUTES) {
    const m = pattern.exec(bare);
    if (!m) continue;
    if (how.local) return { path: '', local: how.local };
    const target = to(m);
    return target ? { path: target + guestQuery(query), ...(how.adapt ? { adapt: how.adapt } : {}) } : null;
  }
  return null;
}

/** From now on the owner's code reaches the guest routes. */
export function useGuestRoutes() {
  setGuestRoutes(guestRouteOf);
}
