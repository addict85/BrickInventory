/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { AppConfig } from '../infra/config';
import type { MailServices } from '../mail';
import type { Db, DbInterface } from '../../db/database';
import { bound, type Context } from '../infra/area';
import type { FinancesReadModel } from './readModel';
import type { Compartments } from '../infra/cache';
import * as valuation from './repository/valuation';
import * as profitLoss from './repository/profitLoss';
import * as marketPrices from './repository/marketPrices';
import * as portfolioCurve from './repository/portfolioCurve';
import * as priceAlerts from './repository/priceAlerts';
import * as priceCache from './repository/priceCache';
import * as priceRun from './repository/priceRun';
import * as priceHistory from './repository/priceHistory';
import * as setValueOf from './repository/setValue';
import * as exchangeRates from './repository/exchangeRates';
import * as valuationState from './repository/valuationState';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { CatalogServices, BricklinkServices } from '../catalog';
import type { JobsServices, JobStateServices } from '../jobQueue';
import type { ExternalSourcesServices } from '../externalSources';
import type { Clock } from '../infra/clock';

/** Bound per connection, so that a transaction's reads see its own writes. */
export type FinancesReadModelFor = (db: DbInterface) => FinancesReadModel;

export interface FinancesDependencies {
  clock: Clock;
  config: Readonly<AppConfig>;
  db: Db;
  settings: SettingsServices;
  jobQueue: JobsServices;
  jobState: JobStateServices;
  household: HouseholdServices;
  catalog: CatalogServices;
  bricklink: BricklinkServices;
  externalSources: ExternalSourcesServices;
  compartments: Compartments;
  mail: MailServices;
  /** The inventory's and the wanted list's data, implemented by those areas (readModel.ts). */
  readModel: FinancesReadModelFor;
}

/** Valuation, acquisitions, profit and market prices. */
const holdingAccess = (db: Db, readModel: FinancesReadModelFor) => ({
  holdings: readModel(db),
  valuation: {
    catalogFeatures: bound(db)(valuation.catalogFeatures),
  },
  profitLoss: {
    marketPricesNowAndFirst: bound(db)(profitLoss.marketPricesNowAndFirst),
  },
  valuationStore: {
    state: bound(db)(valuationState.valuationState),
    lock: bound(db)(valuationState.lockValuation),
    store: bound(db)(valuationState.storeValuation),
    stored: bound(db)(valuationState.storedValuations),
  },
  marketPrices: {
    setPriceFromCache: bound(db)(marketPrices.setPriceFromCache),
    minifigsPricesFromCache: bound(db)(marketPrices.minifigsPricesFromCache),
    partsPricesFromCache: bound(db)(marketPrices.partsPricesFromCache),
    estimatedMinifigsPrices: bound(db)(marketPrices.estimatedMinifigsPrices),
    estimatedMinifigsPrice: bound(db)(marketPrices.estimatedMinifigsPrice),
    rememberEstimatedMinifigsPrice: bound(db)(marketPrices.rememberEstimatedMinifigsPrice),
    rememberEstimatedMinifigsHistory: bound(db)(marketPrices.rememberEstimatedMinifigsHistory),
  },
  portfolioCurve: {
    historyBuckets: bound(db)(portfolioCurve.historyBuckets),
  },
});

/** Alerts, price cache, price run and exchange rates. */
const priceAccess = (db: Db) => ({
  priceAlerts: {
    transferAlarm: bound(db)(priceAlerts.transferAlarm),
    writeAlarm: bound(db)(priceAlerts.writeAlarm),
    removeAlarm: bound(db)(priceAlerts.removeAlarm),
    alertsForSet: bound(db)(priceAlerts.alertsForSet),
    alertsInScope: bound(db)(priceAlerts.alertsInScope),
    databaseNow: bound(db)(priceAlerts.databaseNow),
    alertsOfAccount: bound(db)(priceAlerts.alertsOfAccount),
    allActiveAlerts: bound(db)(priceAlerts.allActiveAlerts),
    cachePriceForAlarm: bound(db)(priceAlerts.cachePriceForAlarm),
    setAlarmBack: bound(db)(priceAlerts.setAlarmBack),
    resolveAlarmFrom: bound(db)(priceAlerts.resolveAlarmFrom),
    setNameFromMaster: bound(db)(priceAlerts.setNameFromMaster),
    alertsCsvBatches: bound(db)(priceAlerts.alertsCsvBatches),
  },
  priceCache: {
    deleteAllSetPrices: bound(db)(priceCache.deleteAllSetPrices),
    setPriceFresh: bound(db)(priceCache.setPriceFresh),
    setPricesLatest: bound(db)(priceCache.setPricesLatest),
    rememberSetPrice: bound(db)(priceCache.rememberSetPrice),
    rememberSetHistory: bound(db)(priceCache.rememberSetHistory),
    partsPricesLatest: bound(db)(priceCache.partsPricesLatest),
    marketPriceFromCache: bound(db)(priceCache.marketPriceFromCache),
    marketPriceFromHistory: bound(db)(priceCache.marketPriceFromHistory),
    minifigsPricesLatest: bound(db)(priceCache.minifigsPricesLatest),
    partPriceFresh: bound(db)(priceCache.partPriceFresh),
    minifigPriceFresh: bound(db)(priceCache.minifigPriceFresh),
    rememberPartPrice: bound(db)(priceCache.rememberPartPrice),
    rememberPartHistory: bound(db)(priceCache.rememberPartHistory),
    rememberMinifigPrice: bound(db)(priceCache.rememberMinifigPrice),
    rememberMinifigHistory: bound(db)(priceCache.rememberMinifigHistory),
  },
  priceRun: {
    writeDailyStatus: bound(db)(priceRun.writeDailyStatus),
    setsWithAlarm: bound(db)(priceRun.setsWithAlarm),
  },
  priceHistory: {
    dailyPricesForSet: bound(db)(priceHistory.dailyPricesForSet),
    cachePricesForSet: bound(db)(priceHistory.cachePricesForSet),
    deleteOldHistory: bound(db)(priceHistory.deleteOldHistory),
    manualSeries: bound(db)(priceHistory.manualSeries),
    cachePricesAfterKey: bound(db)(priceHistory.cachePricesAfterKey),
  },
  setValueOf: {
    cachePricesForSets: bound(db)(setValueOf.cachePricesForSets),
  },
  exchangeRates: {
    writeRates: bound(db)(exchangeRates.writeRates),
    givesEsRates: bound(db)(exchangeRates.givesEsRates),
  },
});

export const access = (db: Db, readModel: FinancesReadModelFor) => ({
  ...holdingAccess(db, readModel),
  ...priceAccess(db),
});
export type FinancesContext = Context<FinancesDependencies, ReturnType<typeof access>>;
