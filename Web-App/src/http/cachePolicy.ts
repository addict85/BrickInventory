/** Cache rules of the API. A pure read of an account's own data may be kept by the browser and the app, as
 * long as each use asks again (`private, no-cache`): the ETag then turns an unchanged answer into a 304
 * without a body. Everything that carries tokens, vouchers, sessions, settings or administration stays
 * `no-store` (startup/app.ts), so it never lands on a disk. */
import type { Route } from '../contract/base';

export const REVALIDATE = 'private, no-cache';

/** Paths whose answers name secrets or account access, or whose GET starts work instead of reading. */
const NEVER_STORED =
  /^\/api\/v2\/(?:vouchers|auth|settings|shares?|admin|setup|startup-status|health)(?:\/|$)|\/instructions\/fetch$|\/partslist-pdf\/|\/import\/csv\//;

/** Whether a contract route answers `private, no-cache` with an ETag instead of `no-store`. */
export function revalidates(key: string, route: Route): boolean {
  const [method, path = ''] = key.split(' ');
  if (method !== 'GET' || route.secret || route.kind || route.access !== 'login') return false;
  return !NEVER_STORED.test(path);
}
