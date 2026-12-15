// Where the owner's reads go for a share's guest: the table npm run contract writes from the contract's
// `guestOf` (guest-routes.js). Whatever is not in it, and every write, never leaves the page
// (generic/api-raw.js): the owner's routes stay closed to guests, and their side effects with them.
import { setGuestRoutes } from '../core/share-mode.js';
import { GUEST_ROUTES } from './guest-routes.js';

/** The guest route's own query fields only: scope and storage location are the owner's and stay home.
 * @param {string} query @param {readonly string[]} fields */
function guestQuery(query, fields) {
  const q = new URLSearchParams(query);
  for (const k of [...q.keys()]) if (!fields.includes(k)) q.delete(k);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** The guest path for an owner path, its placeholders carried over; undefined: no line matches.
 * @param {string} bare @returns {{ to: string | null, fields: readonly string[] } | undefined} */
function lookUp(bare) {
  const parts = bare.split('/');
  for (const [from, to, fields] of GUEST_ROUTES) {
    const pattern = from.split('/');
    if (pattern.length !== parts.length) continue;
    /** @type {Record<string, string>} */
    const args = {};
    const fits = pattern.every((p, i) => {
      const part = parts[i] ?? '';
      if (!p.startsWith(':')) return p === part;
      args[p] = part;
      return part !== '';
    });
    if (fits) return { to: to?.replace(/:\w+/g, p => args[p] ?? p) ?? null, fields };
  }
  return undefined;
}

/** @type {import('../core/share-mode.js').GuestRoute} */
function guestRouteOf(method, path) {
  const [bare = '', query = ''] = path.split('?');
  if (bare.startsWith('/v2/share/')) return { path };
  if (method !== 'GET') return null;
  const hit = lookUp(bare);
  return hit?.to ? { path: hit.to + guestQuery(query, hit.fields) } : null;
}

/** From now on the owner's code reaches the guest routes. */
export function useGuestRoutes() {
  setGuestRoutes(guestRouteOf);
}
