/** The owner's GET each guest route of a share answers for on the guest page, where the owner's own
 * views run (public/js/guest-app.js). tsc holds both sides to contract keys; npm run contract checks
 * the placeholders and writes public/js/generic/guest-routes.js from it. */
import type { Key } from './index';

type GuestKey = Extract<Key, `GET /api/v2/share/${string}`>;
type OwnerKey = Exclude<Extract<Key, `GET ${string}`>, GuestKey>;

export const GUEST_OF: Partial<Record<GuestKey, OwnerKey>> = {
  'GET /api/v2/share/sets': 'GET /api/v2/sets',
  'GET /api/v2/share/stats': 'GET /api/v2/stats',
  'GET /api/v2/share/sets/:setNumber': 'GET /api/v2/sets/:setNumber',
  'GET /api/v2/share/sets/:setNumber/acquisitions': 'GET /api/v2/sets/:setNumber/acquisitions',
  'GET /api/v2/share/sets/:setNumber/price-history': 'GET /api/v2/sets/:setNumber/price-history',
  'GET /api/v2/share/parts': 'GET /api/v2/parts',
  'GET /api/v2/share/parts/stats': 'GET /api/v2/parts/stats',
  'GET /api/v2/share/parts/colors': 'GET /api/v2/parts/colors',
  'GET /api/v2/share/parts/categories': 'GET /api/v2/parts/categories',
  'GET /api/v2/share/parts/manual': 'GET /api/v2/parts/manual',
  'GET /api/v2/share/parts/:partNumber/:colorId': 'GET /api/v2/parts/:partNumber/:colorId/sets',
  'GET /api/v2/share/minifigs': 'GET /api/v2/minifigs',
  'GET /api/v2/share/minifigs/stats': 'GET /api/v2/minifigs/stats',
  'GET /api/v2/share/minifigs/manual': 'GET /api/v2/minifigs/manual',
  'GET /api/v2/share/minifigs/:figNumber': 'GET /api/v2/minifigs/:figNumber/sets',
  'GET /api/v2/share/wanted': 'GET /api/v2/wanted',
  'GET /api/v2/share/finances/sets': 'GET /api/v2/finance/valuation',
  'GET /api/v2/share/finances/parts': 'GET /api/v2/finance/parts-valuation',
  'GET /api/v2/share/finances/minifigs': 'GET /api/v2/finance/minifigs-valuation',
  'GET /api/v2/share/finances/overview': 'GET /api/v2/finance/overview',
};
