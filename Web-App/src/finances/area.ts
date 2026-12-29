import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, readsTogether, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as marketPrice from './marketPrice';
import * as overview from './overview';
import * as priceHistory from './priceHistory';
import * as pagedValuation from './calculation/pagedValuation';
import * as pieceValuation from './calculation/pieceValuation';
import * as gainLossService from './calculation/profitLoss';
import * as prices from './calculation/prices';
import * as priceRunService from './priceRun';
import * as priceRule from './priceRule';
import { brickowlKeyChanged } from './brickowlSync';
import { askActiveSetPrice, priceServiceAccess } from './priceService';
import { financesJobKinds } from './jobs';
import * as exchangeRatesService from './exchangeRates';
import { createPriceAlerts } from './alerts';
import * as renumber from './repository/renumber';
import { access, type FinancesDependencies, type FinancesContext } from './context';

export type { FinancesDependencies, FinancesContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<FinancesContext> | undefined;

/** Valuation and market prices; the price alerts are a facade of their own (alerts/). */
export function createFinances(a: Omit<FinancesDependencies, 'compartments'>, inspect?: InspectFacade) {
  // The price cache applies per currency: a change requires a full price run.
  a.settings.onCurrencyChange(() => a.jobState.advanceSchedule('prices'));
  const deps: FinancesDependencies = { ...a, compartments: new Compartments() };
  return {
    finances: createFinancesCore(deps, inspect?.('finances')),
    priceAlerts: createPriceAlerts(deps, inspect?.('priceAlerts')),
  };
}

function createFinancesCore(deps: FinancesDependencies, inspect?: Inspect<FinancesContext>) {
  return buildArea(
    deps,
    (db: Database) => access(db, deps.readModel),
    (k: FinancesContext) => ({
      ...bindAll(k.db, renumber, ['renumberPriceCaches']),
      ...bindAll(k, marketPrice, ['currentMarketPrice']),
      marketPriceFromCache: k.priceCache.marketPriceFromCache,
      marketPriceFromHistory: k.priceCache.marketPriceFromHistory,
      ...bindAll(k, marketPrice, [
        'partState',
        'marketPricesFromCacheForMinifigs',
        'marketPricesFromCacheForParts',
        'figMarketPriceWithOrigin',
        'marketPriceWithOrigin',
        'currentMinifigMarketPrice',
        'currentPartMarketPrice',
      ]),
      // The valuations read a dozen tables: in one transaction (one connection, one proof) per request.
      financeOverview: bound(k)(readsTogether(overview.financeOverview)),
      ...bindAll(k, priceHistory),
      valueSets: bound(k)(readsTogether(pagedValuation.valueSets)),
      valueMinifigs: bound(k)(readsTogether(pieceValuation.valueMinifigs)),
      valueParts: bound(k)(readsTogether(pieceValuation.valueParts)),
      gainAndLoss: bound(k)(readsTogether(gainLossService.gainAndLoss)),
      ...bindAll(k, gainLossService, ['setTiles', 'setValuation']),
      setState: bound(k)(prices.conditionForSet),
      ...bindAll(k, prices, ['emptyPriceCache', 'fetchPrice']),
      fetchPriceForSet: bound(k)(priceRunService.fetchPriceForSet),
      ...bindAll(k, priceRule),
      ...bindAll(k, exchangeRatesService, ['scheduleRateFetch']),
      brickowlKeyChanged: bound(k)(brickowlKeyChanged),
      priceServiceAccess: bound(k)(priceServiceAccess),
      askActiveSetPrice: bound(k)(askActiveSetPrice),
      jobKinds: () => financesJobKinds(k),
    }),
    inspect,
  );
}

export type FinancesServices = ReturnType<typeof createFinances>['finances'];
export type { PriceAlertsServices } from './alerts';
