/** How much /api/v1 is still used, per route and kind of client: counted in memory on the hot path,
 * added to api_v1_calls once a minute. The admin page reads the last 30 days from there. */
import * as repo from './repository/apiV1Calls';
import type { Querier } from './repository/appLogs';
import { processWide } from './processWide';

export type { V1CallRow } from './repository/apiV1Calls';

const FLUSH_MS = 60_000;
const CLEANUP_MS = 24 * 60 * 60 * 1000;
/** Routes come from the contract and clients from a fixed list; the cap only guards against a bug. */
const MAX_KEYS = 2000;
const SEP = '\u0000';

const S = processWide('apiV1Usage', () => ({
  pool: null as Querier | null,
  report: (_e: unknown): void => undefined,
  pending: new Map<string, number>(),
  timers: [] as NodeJS.Timeout[],
}));

/** A small fixed vocabulary instead of the user agent itself: the table must not grow per device,
 * and the text would say more about a person than the question needs. */
export function clientKind(appApi: string | undefined, userAgent: string | undefined): string {
  if (appApi !== undefined) return /^\d{1,3}$/.test(appApi) ? `app:${appApi}` : 'app';
  const ua = userAgent ?? '';
  if (/okhttp|Dalvik/i.test(ua)) return 'app';
  if (/Mozilla\//.test(ua)) return 'browser';
  if (/curl|wget|python|node|go-http|httpie|postman/i.test(ua)) return 'script';
  return ua ? 'other' : 'unknown';
}

export function countV1Call(route: string, client: string): void {
  const key = route.slice(0, 120) + SEP + client.slice(0, 40);
  const n = S.pending.get(key);
  if (n === undefined && S.pending.size >= MAX_KEYS) return;
  S.pending.set(key, (n ?? 0) + 1);
}

/** A failed write keeps the counts for the next round instead of losing them, and is reported. */
export async function flushV1Calls(): Promise<void> {
  const pool = S.pool;
  if (!pool || !S.pending.size) return;
  const taken = [...S.pending];
  S.pending.clear();
  const rows = taken.map(([key, count]) => {
    const [route = '', client = ''] = key.split(SEP);
    return { route, client, count };
  });
  await repo.addV1Calls(pool, rows).catch((e: unknown) => {
    for (const [key, count] of taken) S.pending.set(key, (S.pending.get(key) ?? 0) + count);
    S.report(e);
  });
}

export function v1UsageToDatabase(pool: Querier, report: (e: unknown) => void): void {
  for (const t of S.timers.splice(0)) clearInterval(t);
  S.pool = pool;
  S.report = report;
  S.timers.push(
    setInterval(() => void flushV1Calls(), FLUSH_MS),
    setInterval(() => repo.deleteOldV1Calls(pool).catch(report), CLEANUP_MS),
  );
  for (const t of S.timers) t.unref();
}

/** Before the pool closes: the last minute's counts still go in. */
export async function stopV1Usage(): Promise<void> {
  for (const t of S.timers.splice(0)) clearInterval(t);
  await flushV1Calls();
  S.pool = null;
}

export const v1CallsSince = repo.v1CallsSince;
