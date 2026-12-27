import type { Key } from './index';

/** The read-only lists of the collection the installed app keeps for offline (src/profile/serviceWorker.ts);
 * `npm run contract` hands them on to the page, which keeps everything else itself. An allowlist on
 * purpose: a route with a secret, a token or a voucher code can never land in the cache by being added later. */
export const OFFLINE_LISTS = [
  'GET /api/v2/finance/curve',
  'GET /api/v2/finance/minifigs-valuation',
  'GET /api/v2/finance/overview',
  'GET /api/v2/finance/parts-valuation',
  'GET /api/v2/finance/valuation',
  'GET /api/v2/minifigs',
  'GET /api/v2/minifigs/manual',
  'GET /api/v2/minifigs/stats',
  'GET /api/v2/parts',
  'GET /api/v2/parts/categories',
  'GET /api/v2/parts/colors',
  'GET /api/v2/parts/manual',
  'GET /api/v2/parts/stats',
  'GET /api/v2/sets',
  'GET /api/v2/sets/household-members',
  'GET /api/v2/stats',
  'GET /api/v2/storage',
  'GET /api/v2/storage/locations',
  'GET /api/v2/wanted',
] as const satisfies readonly Extract<Key, `GET ${string}`>[];
