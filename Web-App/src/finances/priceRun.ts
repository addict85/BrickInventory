import { savePrice, cacheUsable, priceFromCache, parallelLimit } from './financeCalc';
import { reportError, errorMessage, logAndContinue } from '../infra/error';
import { JobMove, type JobContext, progressWithout, textPart } from '../jobQueue';
import { hasPrice } from '../catalog';
import { claimSessionLock } from '../../db/txLock';
import { LOCKS } from '../infra/lockNamespaces';
import { attempt } from '../infra/result';
import { conditionOf } from '../contract/input';
import type { FinancesContext } from './context';
import { activePriceSource, priceSourceAccess } from './priceService';
import type { PriceSource } from './priceSource/source';
import type { PriceLeader } from './rows';
import { checkSets } from './priceAlert';
import { log } from '../infra/log';
import { DEFAULT_CURRENCY } from '../contract/currencies';

/** The job runs in the job process, reading happens in the web process — hence in run_state. */
const PRICE_STATUS = 'preis_job_stand';
const _log: string[] = [];

const PRICE_JOB_LOCK = LOCKS.PRICE_JOB;

/** On an OWN connection for the whole runtime: manual triggers
 * run in other processes, `state.running` does not see them.
 * @returns release function, or null if a run is already going on elsewhere */
async function acquireRunLock(k: FinancesContext): Promise<(() => Promise<void>) | null> {
  let releaseLock: (() => Promise<void>) | null;
  try {
    releaseLock = await claimSessionLock(k.db, PRICE_JOB_LOCK);
  } catch (e) {
    // Exception: better to run without a lock than not at all; within the process the kind's exclusivity protects.
    report(k, `lock not available (${errorMessage(e)}) — run without cross-process protection`);
    return async () => {};
  }
  if (!releaseLock) return null;
  const f = releaseLock;
  return () => f().catch(e => report(k, `lock could not be released: ${errorMessage(e)}`));
}

function report(k: Pick<FinancesContext, 'clock'>, msg: string) {
  const line = `[${k.clock.date().toISOString().replace('T', ' ').substring(0, 19)}] ${msg}`;
  log.info(`[price-job] ${msg}`);
  _log.unshift(line);
  if (_log.length > 50) _log.length = 50;
}

/** @internal only tests read it */
export async function fetchAndCachePrice(
  k: FinancesContext,
  setNumber: string,
  condition: string,
  guideType: string,
  currency: string,
  forceTtlHours = 0,
) {
  const source = await activePriceSource(k);
  if (source.knownWithoutPrice(await k.bricklink.catalogEntry(setNumber), k.clock.now())) return 'skipped_gear';

  const ttl = Math.max(1, forceTtlHours);
  // The same freshness rule as in the request path: a zero row is retried after six hours as well.
  const present = await priceFromCache(k, setNumber, condition, currency, ttl);
  if (cacheUsable(present, ttl, k.clock.now())) return 'skipped';

  if (!(await source.quotaFree(k))) return 'rate_limited';

  const fallback = condition === 'N' ? 'U' : 'N';
  let g: PriceLeader | null;
  try {
    g = await source.setPrice(k, setNumber, guideType, { condition, currency });
  } catch (e) {
    const waits = source.waits(e);
    if (waits) return waits === 'service' ? 'unreachable' : 'skipped';
    report(k, `Error ${setNumber} (${condition}): ${errorMessage(e).substring(0, 60)}`);
    return 'error';
  }

  // A response with nothing but zeros is written as well: it holds back the next run, otherwise
  // the same set would cost two fetches every time.
  const p = await savePrice(k, setNumber, condition, currency, g, source.id);

  if (!hasPrice({ avg_price: p.avg, qty_avg_price: p.qavg }) && (await source.quotaFree(k))) {
    try {
      const g2 = await source.setPrice(k, setNumber, guideType, { condition: fallback, currency });
      await savePrice(k, setNumber, fallback, currency, g2, source.id);
    } catch (e) {
      reportError('price-job:fallback-condition', e);
    }
  }
  return 'updated';
}

/** Counters and abort reasons of a run, shared by all parallel sets. */
interface RunState {
  source: PriceSource;
  updated: number;
  skipped: number;
  errors: number;
  omitted: number;
  // Once the quota is used up, every further set would come back with the same answer.
  limitReached?: boolean;
  notReachable?: boolean;
  current: number;
  total: number;
}

/** Wishlist items too: /price-history only reads the cache; without this run their history would stay empty. */
async function pricedSetsPerAccount(k: FinancesContext): Promise<Map<number, string[]>> {
  const own = await k.holdings.ownedSets();
  const wanted = await attempt('price-job:wanted', k.holdings.wantedSets());
  if (!wanted.ok) report(k, 'wanted list not readable — own sets only');
  const perAccount = new Map<number, string[]>();
  for (const r of [...own, ...(wanted.ok ? wanted.value : [])].sort((a, b) => a.user_id - b.user_id)) {
    const list = perAccount.get(r.user_id) ?? [];
    if (!list.includes(r.set_number)) list.push(r.set_number);
    perAccount.set(r.user_id, list);
  }
  return perAccount;
}

/** The price service at its daily limit or unreachable: said once per run, the rest follows next run. */
function noteUnavailable(k: Pick<FinancesContext, 'clock'>, st: RunState, r: 'rate_limited' | 'unreachable'): void {
  const limit = r === 'rate_limited';
  if (limit ? !st.limitReached : !st.notReachable)
    report(
      k,
      `${limit ? `${st.source.name} daily limit reached` : st.source.notReachable} — the remaining sets follow in the next run`,
    );
  if (limit) st.limitReached = true;
  else st.notReachable = true;
  st.omitted++;
}

/** A set in all conditions it needs; the result counts in `st`. */
async function refreshSet(
  k: FinancesContext,
  sn: string,
  states: string[],
  currency: string,
  ttl: number,
  st: RunState,
) {
  let last = 'skipped';
  for (const c of states) {
    try {
      const r = await fetchAndCachePrice(k, sn, c, 'sold', currency, ttl);
      if (r === 'rate_limited' || r === 'unreachable') {
        noteUnavailable(k, st, r);
        return 'rate_limited';
      }
      if (r === 'updated') {
        st.updated++;
        last = 'updated';
      } else if (last !== 'updated') st.skipped++;
    } catch (e) {
      st.errors++;
      report(k, `Error ${sn} (${c}): ${errorMessage(e).substring(0, 80)}`);
      last = 'error';
    }
  }
  return last;
}

/** 'sold' = prices actually achieved in the last six months; five sets in parallel. */
async function refreshAccount(
  k: FinancesContext,
  userId: number,
  setNumbers: string[],
  st: RunState,
  job?: JobContext,
) {
  const currency = await k.settings.userValue(userId, 'currency', DEFAULT_CURRENCY);
  const ttlHours = await k.settings.globalSetting('price_cache_ttl');
  const valid = setNumbers.filter(sn => /^[a-zA-Z0-9]+-\d+$/.test(sn));
  // Three queries per account instead of per set.
  const states = await statesPerSet(k, userId, valid);
  const tasks = valid.map(sn => async () => {
    st.current++;
    job?.signal.throwIfAborted();
    if (st.limitReached || st.notReachable) {
      st.omitted++;
      return 'rate_limited';
    }
    if (job && st.current % 10 === 1)
      await job.progress({ done: st.current, total: st.total, text: `${sn} (${st.current}/${st.total})` });
    return refreshSet(k, sn, states.get(sn) ?? ['N'], currency, ttlHours, st);
  });
  await parallelLimit(tasks, 5);
}

/** Once per run, not per fetch; a failure is recorded in the state, throwing it would repeat the whole run. */
async function afterRun(k: FinancesContext, job?: JobContext) {
  report(k, 'Writing daily price_history snapshot from price_cache...');
  const state = await attempt('price-job:daily-state', k.priceRun.writeDailyStatus());
  if (state.ok) report(k, `Daily snapshot: ${state.value} price history entries inserted`);
  const alerts = await attempt('price-job:price-alerts', async () => {
    const waiting = await k.priceRun.setsWithAlert();
    const reported = await checkSets(k, waiting, k.mail);
    if (waiting?.length) report(k, `price alert: ${waiting.length} sets checked, ${reported} reported`);
  });
  const missing = [
    ...(state.ok ? [] : [{ code: 'daily-state', word: 'Tagesstand' }]),
    ...(alerts.ok ? [] : [{ code: 'price-alerts', word: 'Preisalarme' }]),
  ];
  if (missing.length) await job?.progress(progressWithout(missing));
}

async function reportResult(k: FinancesContext, st: RunState, duration: number, job?: JobContext) {
  const reason = st.notReachable ? `${st.source.name} not reachable` : 'the daily limit';
  report(
    k,
    `Done: ${st.updated} updated, ${st.skipped} skipped, ${st.errors} errors${st.omitted ? `, ${st.omitted} left out because of ${reason}` : ''} — ${(duration / 1000).toFixed(1)}s`,
  );
  await rememberStatus(k, {
    lastRun: k.clock.date().toISOString(),
    lastDuration: duration,
    lastUpdated: st.updated,
    lastErrors: st.errors,
  });
  await job?.progress({
    done: st.total,
    total: st.total,
    text: `${st.updated} aktualisiert, ${st.errors} Fehler — ${(duration / 1000).toFixed(1)}s`,
    parts: [textPart('updated_errors', { upd: st.updated, err: st.errors, sec: (duration / 1000).toFixed(1) })],
  });
}

/** If another process holds the lock, the job is retried one minute later. */
async function runPriceRefresh(k: FinancesContext, job?: JobContext) {
  const { source, access } = await priceSourceAccess(k);
  if (!access || !(await source.ready(k, 'set'))) {
    report(k, `${access ? source.notReachable : `${source.name} credentials not configured`}, skipping`);
    await rememberStatus(k, {});
    return;
  }
  const releaseLock = await acquireRunLock(k);
  if (!releaseLock) throw new JobMove(new Date(k.clock.now() + 60_000), 'already running in another process');
  const t0 = k.clock.now();
  const st: RunState = { source, updated: 0, skipped: 0, errors: 0, omitted: 0, current: 0, total: 0 };
  await job?.progress({ done: 0, total: 0, text: 'Starte…', parts: [textPart('starting')] });
  try {
    const perAccount = await pricedSetsPerAccount(k);
    st.total = [...perAccount.values()].reduce((n, l) => n + l.length, 0);
    if (!st.total) {
      report(k, 'No sets, nothing to do');
      await rememberStatus(k, { lastRun: k.clock.date().toISOString() });
      return;
    }
    report(k, `Starting: ${st.total} set-slots`);
    await job?.progress({ done: 0, total: st.total, text: `0/${st.total} Sets` });
    for (const [userId, setNumbers] of perAccount) await refreshAccount(k, userId, setNumbers, st, job);
    await reportResult(k, st, k.clock.now() - t0, job);
    await afterRun(k, job);
  } catch (e) {
    report(k, `Fatal: ${errorMessage(e)}`);
    await rememberStatus(k, {});
    throw e;
  } finally {
    await releaseLock(); // MUST stay here: otherwise a crashed run blocks the lock
  }
}

/** Mixed sets need both prices, pure ones one; one version for nightly run and capture.
 * @param hintCondition condition of an acquisition that does not exist yet */
async function statesPerSet(
  k: FinancesContext,
  userId: number,
  setNumbers: string[],
  hintCondition: string | null = null,
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (!setNumbers.length) return result;

  type StateRow = { set_number: string; c?: string | null };
  const collect = async (query: Promise<StateRow[]>): Promise<Map<string, Set<string>>> => {
    // No catch: without the conditions every set would fall back to 'N', and the used price would be silently missing.
    const rows = await query;
    const m = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!m.has(r.set_number)) m.set(r.set_number, new Set<string>());
      m.get(r.set_number)!.add(conditionOf(r.c));
    }
    return m;
  };

  const recorded = await collect(k.holdings.recordedStates(userId, setNumbers));
  const wanted = await collect(k.holdings.desiredStates(userId, setNumbers));

  for (const sn of setNumbers) {
    // Without an acquisition the hint is the only source: the new set's acquisition is not yet
    // written (conditionsNeededFor).
    const own = new Set<string>(recorded.get(sn) ?? []);
    if (hintCondition === 'U' || hintCondition === 'N') own.add(hintCondition);
    for (const c of wanted.get(sn) ?? []) own.add(c);
    result.set(sn, own.size ? [...own] : ['N']);
  }
  return result;
}

/** On capture the acquisition does not exist yet; without the hint the
 * rule would fall back to 'N'.
 * @returns e.g. ['N'], ['U'] or ['N','U']
 * @internal only tests read it */
export async function conditionsNeededFor(
  k: FinancesContext,
  setNumber: string,
  userId: number,
  hintCondition: string | null = null,
): Promise<string[]> {
  return (await statesPerSet(k, userId, [setNumber], hintCondition)).get(setNumber) ?? ['N'];
}

async function fetchPriceForSet(
  k: FinancesContext,
  setNumber: string,
  userId: number,
  hintCondition: string | null = null,
) {
  if (!/^[a-zA-Z0-9]+-\d+$/.test(setNumber)) {
    report(k, `Skipping invalid: ${setNumber}`);
    return;
  }
  const { source, access } = await priceSourceAccess(k);
  if (!access) return;
  try {
    const currency = await k.settings.userValue(userId, 'currency', DEFAULT_CURRENCY);
    const guideType = 'sold';
    // All conditions the set has — otherwise one half is missing for mixed sets.
    const conditions = await conditionsNeededFor(k, setNumber, userId, hintCondition);
    report(k, `Immediate price fetch: ${setNumber} (${conditions.join('+')})`);
    for (const c of conditions) {
      const r = await fetchAndCachePrice(k, setNumber, c, guideType, currency, 0);
      if (r === 'rate_limited' || r === 'unreachable') {
        report(
          k,
          `${r === 'rate_limited' ? `${source.name} daily limit reached` : source.notReachable} — ${setNumber} follows in the next run`,
        );
        break;
      }
    }
    report(k, `Immediate price done: ${setNumber}`);
  } catch (e) {
    // Connection errors resolve on the next attempt.
    const isConnErr =
      errorMessage(e).includes('timeout') ||
      errorMessage(e).includes('terminated') ||
      errorMessage(e).includes('connect');
    if (!isConnErr) report(k, `Immediate price failed for ${setNumber}: ${errorMessage(e).substring(0, 80)}`);
  }
}

async function rememberStatus(k: FinancesContext, fresh: Record<string, unknown>): Promise<void> {
  const previous = await k.jobState.readState(PRICE_STATUS).then(
    r => (r ? JSON.parse(r) : {}),
    () => ({}),
  );
  await k.jobState
    .setState(PRICE_STATUS, JSON.stringify({ ...previous, ...fresh, log: _log.slice(0, 15) }))
    .catch(logAndContinue('price-job:progress'));
}

export { runPriceRefresh, fetchPriceForSet };
