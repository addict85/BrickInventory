/** A budget per account for the logged-in API, weighted by cost (PDF, imports, external fetches), so that
 * an account cannot call expensive paths in rapid succession. Counted in the database (api_budget):
 * every web process on it shares the same budget. */
import type { Request, Response, NextFunction } from 'express';
import { userId } from './userId';
import { sendError } from './httpResponse';
import { keyForRequest, type Key } from '../contract';
import type { Clock } from '../infra/clock';

export const WINDOW_MS = 5 * 60 * 1000;
/** Units per account and window; a read call counts 1. The heaviest browsing session measured
 * (05.12.2026: admin with household, 400 sets, catalog jumps, wanted details, open monitor) used about
 * 215 units in 4.5 minutes; 1200 keeps that at a fifth, while a loop of 20 requests/s still hits 429
 * after one minute. */
export const BUDGET = 1200;
/** Job starts per account and window — in addition to the consumption above. */
export const JOB_BUDGET = 20;

export const COST = { normal: 1, fetch: 5, job: 25 } as const;

/** What starts a job, an upload or a run of several seconds.
 * Deliberately enumerated instead of "everything under /admin": a new route should
 * stand out here and not silently land in the normal budget. Contract keys instead of path patterns:
 * what gets classified is the route Express will find, not a spelling of it. */
const JOBS: ReadonlySet<Key> = new Set<Key>([
  'POST /api/v2/sets/partslist-pdf',
  'POST /api/v2/sets/import/csv',
  'POST /api/v2/sets/add-stream',
  'POST /api/v2/parts/import/csv',
  'POST /api/v2/minifigs/import/csv',
  'POST /api/v2/wanted/import/csv',
  'POST /api/v2/wanted-list/import/xml',
  'POST /api/v2/alerts/import/csv',
  'POST /api/v2/settings/import',
  'POST /api/v2/vouchers/pdf',
  'GET /api/v2/settings/export/data',
]);

/** Calls to a service WITHOUT a daily quota: the image CDN (catalog set image), the UPCitemdb barcode
 * lookup, the LEGO voucher shop and the instruction PDF download the route queues. BrickLink, Rebrickable
 * and Brickset are left out on purpose: checkAndCountQuota (src/externalSources/apiQuota.ts) caps them
 * per account and day, a second weight here only made normal browsing hit 429. */
const FOREIGN_FETCH: ReadonlySet<Key> = new Set<Key>([
  'GET /api/v2/catalog/sets/:setNumber',
  'GET /api/v2/sets/barcode/:barcode',
  'POST /api/v2/sets/:setNumber/instructions',
  'POST /api/v2/vouchers/:id/balance',
]);

/** @param path relative to /api/v2, as apiThrottle sees it there */
export function classification(method: string, path: string): { cost: number; job: boolean } {
  const k = keyForRequest(method === 'HEAD' ? 'GET' : method, `/api/v2${path}`);
  if (!k) return { cost: COST.normal, job: false };
  if (JOBS.has(k)) return { cost: COST.job, job: true };
  if (FOREIGN_FETCH.has(k)) return { cost: COST.fetch, job: false };
  return { cost: COST.normal, job: false };
}

/** The store of the budget (src/throttle, claimApiBudget); src/http knows only its shape. */
export interface BudgetStore {
  claimApiBudget(
    uid: number,
    c: { cost: number; job: boolean; windowS: number; budget: number; jobBudget: number; nowMs: number },
  ): Promise<{ units: number; jobs: number; allowed: boolean; rest_s: string | number }>;
}

/** Rejected requests do not count, otherwise an attack would extend its own lock endlessly. */
export async function checkBudget(store: BudgetStore, uid: number, method: string, path: string, now: number) {
  const { cost, job } = classification(method, path);
  const r = await store.claimApiBudget(uid, {
    cost: cost,
    job: job,
    windowS: WINDOW_MS / 1000,
    budget: BUDGET,
    jobBudget: JOB_BUDGET,
    nowMs: now,
  });
  const restSec = Math.max(1, Number(r.rest_s) || 1);
  return { allowed: r.allowed, cost, job, restSec, units: r.units, jobs: r.jobs };
}

/** Behind loginAtInbox: without an account there is nothing to limit, and
 * login has its own brakes (src/account/loginLimiter.ts). A database error goes to the error
 * path: without the database the request could not be served anyway. */
export function apiThrottle(store: BudgetStore, clock: Clock) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const uid = userId(req);
    if (uid === null) {
      next();
      return;
    }
    let r: Awaited<ReturnType<typeof checkBudget>>;
    try {
      r = await checkBudget(store, uid, req.method, req.path, clock.now());
    } catch (e) {
      next(e);
      return;
    }
    res.setHeader('RateLimit-Limit', String(BUDGET));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, BUDGET - r.units)));
    res.setHeader('RateLimit-Reset', String(r.restSec));
    if (r.allowed) {
      next();
      return;
    }
    res.setHeader('Retry-After', String(r.restSec));
    sendError(req, res, 'too_many', 'too_many_requests', { minutes: Math.max(1, Math.ceil(r.restSec / 60)) });
  };
}
