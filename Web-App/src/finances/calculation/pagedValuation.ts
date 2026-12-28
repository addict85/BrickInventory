/** The sets valuation for a client that pages through it. */
import type { Viewer } from '../../household';
import { Cache } from '../../infra/cache';
import { DEFAULT_CURRENCY } from '../../contract/currencies';
import type { FinancesContext } from '../context';
import type { Scope } from './prices';
import { valuationVersion } from './profitLoss';
import { valueSets as valueAllSets } from './valuation';

type SetsValuation = Awaited<ReturnType<typeof valueAllSets>>;

/** A shorter list fits one page of the clients and is not worth the memory. */
const KEEP_FROM = 500;

/** The sums on every page cover the whole list, so each page would value every set again; the list stays until
 * the client is through, and only while the valuation counters stand still. */
const pagedLists = (k: FinancesContext) =>
  k.compartments.slot(
    'financePagedLists',
    () => new Cache<string, SetsValuation>(20, { ms: 120_000, now: () => k.clock.now() }),
  );

/** @param cursor of the page asked for, '' for the first; undefined asks for the whole list. */
export async function valueSets(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope, cursor?: string) {
  if (cursor === undefined) return valueAllSets(k, viewerId, idsChoice);
  const uids = await k.household.scopeFrom(idsChoice);
  const { user } = await k.settings.userValues(viewerId, { currency: DEFAULT_CURRENCY, language: 'de' }, []);
  const version = await valuationVersion(k, viewerId, uids, user.currency);
  const scope = [...uids].sort((a, b) => a - b).join(',');
  const key = [viewerId, scope, user.currency, user.language, version].join('|');
  const kept = cursor === '' ? undefined : pagedLists(k).get(key);
  if (kept) return kept;
  const list = await valueAllSets(k, viewerId, idsChoice);
  if (list.sets.length > KEEP_FROM) pagedLists(k).set(key, list);
  return list;
}
