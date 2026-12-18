import type { Db } from '../../db/database';
import { bound, buildArea, readsTogether, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as marketPrice from './marketPrice';
import * as overview from './overview';
import * as priceHistory from './priceHistory';
import * as valuationService from './calculation/valuation';
import * as pieceValuation from './calculation/pieceValuation';
import * as gainLossService from './calculation/profitLoss';
import * as prices from './calculation/prices';
import * as priceRunService from './priceRun';
import * as priceRule from './priceRule';
import { financesJobKinds } from './jobs';
import * as exchangeRatesService from './exchangeRates';
import * as priceAlert from './priceAlert';
import * as renumber from './repository/renumber';
import { access, type FinancesDependencies, type FinancesContext } from './context';

export type { FinancesDependencies, FinancesContext } from './context';

export function createFinances(a: Omit<FinancesDependencies, 'compartments'>, inspect?: Inspect<FinancesContext>) {
  // The price cache applies per currency: a change requires a full price run.
  a.settings.onCurrencyChange(() => a.jobQueue.advanceSchedule('prices'));
  return buildArea(
    { ...a, compartments: new Compartments() },
    (db: Db) => access(db, a.readModel),
    (k: FinancesContext) => ({
      // The valuations read a dozen tables: in one transaction (one connection, one proof) per request.
      // The price alerts are services; the price run calls them via the context.
      priceAlert: {
        alarmTransfer: bound(k)(priceAlert.alarmTransfer),
        alertsFromCsv: bound(k)(priceAlert.alertsFromCsv),
        alertsFor: bound(k)(priceAlert.alertsFor),
        allAlerts: bound(k)(priceAlert.allAlerts),
        triggeredSince: bound(k)(priceAlert.triggeredSince),
        priceAlertsAsCsv: bound(k)(priceAlert.priceAlertsAsCsv),
        deleteAlert: bound(k)(priceAlert.deleteAlert),
        setAlert: bound(k)(priceAlert.setAlert),
      },
      renumberAlerts: bound(k.db, renumber.renumberAlerts),
      renumberPriceCaches: bound(k.db, renumber.renumberPriceCaches),
      currentMarketPrice: bound(k)(marketPrice.currentMarketPrice),
      marketPriceFromCache: k.priceCache.marketPriceFromCache,
      marketPriceFromHistory: k.priceCache.marketPriceFromHistory,
      partState: bound(k)(marketPrice.partState),
      marketPricesFromCacheForMinifigs: bound(k)(marketPrice.marketPricesFromCacheForMinifigs),
      marketPricesFromCacheForParts: bound(k)(marketPrice.marketPricesFromCacheForParts),
      figMarketPriceWithOrigin: bound(k)(marketPrice.figMarketPriceWithOrigin),
      marketPriceWithOrigin: bound(k)(marketPrice.marketPriceWithOrigin),
      currentMinifigMarketPrice: bound(k)(marketPrice.currentMinifigMarketPrice),
      currentPartMarketPrice: bound(k)(marketPrice.currentPartMarketPrice),
      financeOverview: bound(k)(readsTogether(overview.financeOverview)),
      priceHistorySet: bound(k)(priceHistory.priceHistorySet),
      priceHistoryPart: bound(k)(priceHistory.priceHistoryPart),
      priceHistoryMinifig: bound(k)(priceHistory.priceHistoryMinifig),
      deleteOldPrices: bound(k)(priceHistory.deleteOldPrices),
      valueSets: bound(k)(readsTogether(valuationService.valueSets)),
      valueMinifigs: bound(k)(readsTogether(pieceValuation.valueMinifigs)),
      valueParts: bound(k)(readsTogether(pieceValuation.valueParts)),
      gainAndLoss: bound(k)(readsTogether(gainLossService.gainAndLoss)),
      setTiles: bound(k)(gainLossService.setTiles),
      setState: bound(k)(prices.conditionForSet),
      emptyPriceCache: bound(k)(prices.emptyPriceCache),
      fetchPrice: bound(k)(prices.fetchPrice),
      fetchPriceForSet: bound(k)(priceRunService.fetchPriceForSet),
      purchasePriceFromInput: bound(k)(priceRule.purchasePriceFromInput),
      manualPurchasePrice: bound(k)(priceRule.manualPurchasePrice),
      scheduleRateFetch: bound(k)(exchangeRatesService.scheduleRateFetch),
      jobKinds: () => financesJobKinds(k),
    }),
    inspect,
  );
}

export type FinancesServices = ReturnType<typeof createFinances>;
