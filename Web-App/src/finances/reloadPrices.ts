/** Prices that a valuation did not find in the cache (src/finances/calculation/valuation.ts):
 * fetched here in the job process, with quota and abort, not in the request. */
import { fetchPrice } from './calculation/prices';
import { fetchPartPrice, fetchMinifigPrice } from './calculation/piecePrices';
import { estimateMinifigsPrice } from './marketPrice';
import { activePriceSource } from './priceService';
import { priceOrNone } from './calculation/prices';
import { checkAbort, JobMove, type JobContext, type Payload } from '../jobQueue';
import { reportError } from '../infra/error';
import type { FinancesContext } from './context';

type Item = Payload<'price_refresh'>['items'][number];

async function fetchOne(k: FinancesContext, p: Item, uid: number, currency: string, ttl: number): Promise<void> {
  if (p.kind === 'set') await fetchPrice(k, p.number, p.condition, 'sold', currency, ttl);
  else if (p.kind === 'part') await fetchPartPrice(k, p.number, p.color, p.condition, currency, ttl);
  else if (p.kind === 'minifig') await fetchMinifigPrice(k, p.number, p.condition, currency, ttl);
  else {
    // A service that knows Rebrickable's figure numbers has the figure's own price instead of the sum of its parts.
    const own =
      (await activePriceSource(k)).knowsOwnFigures &&
      (await priceOrNone(fetchMinifigPrice(k, p.number, p.condition, currency, ttl)));
    if (!own || own.no_price) await estimateMinifigsPrice(k, p.number, uid, p.condition);
  }
}

/** If the daily quota is exhausted, the rest waits until tomorrow; a single failure does not stop the list. */
async function reloadPrices(k: FinancesContext, n: Payload<'price_refresh'>, job: JobContext): Promise<void> {
  const source = await activePriceSource(k);
  if (!(await source.ready(k, 'part'))) throw new JobMove(new Date(k.clock.now() + 3600_000), source.notReachable);
  const ttl = await k.settings.globalSetting('price_cache_ttl');
  for (const [i, p] of n.items.entries()) {
    checkAbort(job);
    if (!(await source.quotaFree(k)))
      throw new JobMove(new Date(k.clock.now() + 6 * 3600_000), `${source.name} daily quota used up`);
    await fetchOne(k, p, n.user_id, n.currency, ttl).catch((e: unknown) =>
      reportError(`price-reload:${p.kind} ${p.number}`, e),
    );
    if (i % 10 === 9) await job.progress({ done: i + 1, total: n.items.length });
  }
}

export { reloadPrices };
