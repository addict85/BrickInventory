/** A budget per account for the logged-in API, weighted by cost (PDF, imports, external fetches), so that
 * an account cannot call expensive paths in rapid succession. Counted in the database (api_budget):
 * every web process on it shares the same budget. */
import type { Request, Response, NextFunction } from 'express';
import { userId } from './userId';
import { failDomain } from '../infra/errorTexts';
import { sendError } from './httpResponse';
import { keyForRequest, type Key } from '../contract';
import type { Clock } from '../infra/clock';

/** @internal only tests read it */
export const WINDOW_MS = 5 * 60 * 1000;
/** Units per account and window; a read call counts 1. The heaviest real browsing (admin with household,
 * 400 sets, catalog jumps, open monitor) uses about 215 units in 4.5 minutes; 1200 keeps that at a
 * fifth, while a loop of 20 requests/s still hits 429 after one minute.
 * @internal only tests read it */
export const BUDGET = 1200;
/** Job starts per account and window — in addition to the consumption above.
 * @internal only tests read it */
export const JOB_BUDGET = 20;

/** @internal only tests read it */
export const COST = { normal: 1, fetch: 5, job: 25 } as const;

/** Enumerated, not "everything under /admin", so a new heavy route stands out; contract keys classify the
 * route Express finds, not a spelling of it. */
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
  'GET /api/v2/vouchers/export/pdf',
  'GET /api/v2/settings/export/data',
]);

/** Services without a daily quota. BrickLink, Rebrickable and Brickset are capped per account and day by
 * checkAndCountQuota; a second weight here made normal browsing hit 429. */
const FOREIGN_FETCH: ReadonlySet<Key> = new Set<Key>([
  'GET /api/v2/catalog/sets/:setNumber',
  'GET /api/v2/sets/barcode/:barcode',
  'POST /api/v2/sets/:setNumber/instructions',
  'POST /api/v2/vouchers/:id/balance',
]);

/** @param path relative to /api/v2, as apiThrottle sees it there */
function classification(method: string, path: string): { cost: number; job: boolean } {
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

/** Rejected requests do not count, otherwise an attack would extend its own lock endlessly.
 * @internal only tests read it */
export function checkBudget(store: BudgetStore, uid: number, method: string, path: string, now: number) {
  return claim(store, uid, classification(method, path), now);
}

async function claim(store: BudgetStore, uid: number, { cost, job }: { cost: number; job: boolean }, now: number) {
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

type Claimed = Awaited<ReturnType<typeof checkBudget>>;

function budgetHeaders(res: Response, r: Claimed): void {
  res.setHeader('RateLimit-Limit', String(BUDGET));
  res.setHeader('RateLimit-Remaining', String(Math.max(0, BUDGET - r.units)));
  res.setHeader('RateLimit-Reset', String(r.restSec));
  if (!r.allowed) res.setHeader('Retry-After', String(r.restSec));
}
const minutes = (r: Claimed) => ({ minutes: Math.max(1, Math.ceil(r.restSec / 60)) });

/** What a request turns out to cost once its body is read, on top of the unit it paid at the entrance:
 * a batch does the work of all its items. All or nothing, so a refused batch has done none of it. */
export async function claimMore(store: BudgetStore, clock: Clock, uid: number, res: Response, units: number) {
  if (units <= 0) return;
  const r = await claim(store, uid, { cost: units, job: false }, clock.now());
  budgetHeaders(res, r);
  if (!r.allowed) failDomain('too_many', 'too_many_requests', minutes(r));
}

/** Behind loginAtEntry: without an account there is nothing to limit, and
 * login has its own throttles (src/account/credentials/loginLimiter.ts). A database error goes to the error
 * path: without the database the request could not be served anyway. */
export function apiThrottle(store: BudgetStore, clock: Clock) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const uid = userId(req);
    if (uid === null) {
      next();
      return;
    }
    let r: Claimed;
    try {
      r = await checkBudget(store, uid, req.method, req.path, clock.now());
    } catch (e) {
      next(e);
      return;
    }
    budgetHeaders(res, r);
    if (r.allowed) next();
    else sendError(req, res, 'too_many', 'too_many_requests', minutes(r));
  };
}
