/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { FinancesConfig } from '../infra/config';
import type { MailServices } from '../mail';
import type { Database, DbInterface } from '../../db/database';
import { bindAll, bound, type Context } from '../infra/area';
import type { FinancesReadModel } from './readModel';
import type { Compartments } from '../infra/cache';
import * as valuation from './repository/valuation';
import * as profitLoss from './repository/profitLoss';
import * as marketPrices from './repository/marketPrices';
import * as portfolioCurve from './repository/portfolioCurve';
import * as priceAlerts from './repository/priceAlerts';
import * as boPrices from './repository/boPrices';
import * as priceCache from './repository/priceCache';
import * as priceRun from './repository/priceRun';
import * as priceHistory from './repository/priceHistory';
import * as priceThinning from './repository/priceThinning';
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
  config: Readonly<FinancesConfig>;
  db: Database;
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
const holdingAccess = (db: Database, readModel: FinancesReadModelFor) => ({
  holdings: readModel(db),
  valuation: {
    ...bindAll(db, valuation),
  },
  profitLoss: {
    ...bindAll(db, profitLoss),
  },
  valuationStore: {
    state: bound(db)(valuationState.valuationState),
    lock: bound(db)(valuationState.lockValuation),
    store: bound(db)(valuationState.storeValuation),
    stored: bound(db)(valuationState.storedValuations),
  },
  marketPrices: {
    ...bindAll(db, marketPrices),
  },
  portfolioCurve: {
    ...bindAll(db, portfolioCurve),
  },
});

/** Alerts, price cache, price run and exchange rates. */
const priceAccess = (db: Database) => ({
  priceAlerts: {
    ...bindAll(db, priceAlerts),
  },
  boPrices: {
    ...bindAll(db, boPrices),
  },
  priceCache: {
    ...bindAll(db, priceCache),
  },
  priceRun: {
    ...bindAll(db, priceRun),
  },
  priceHistory: {
    ...bindAll(db, priceHistory),
  },
  priceThinning: {
    weekBefore: bound(db)(priceThinning.weekBefore),
    oldestPrice: bound(db)(priceThinning.oldestPrice),
    thinPrices: bound(db)(priceThinning.thinPrices),
  },
  setValueOf: {
    ...bindAll(db, setValueOf),
  },
  exchangeRates: {
    ...bindAll(db, exchangeRates),
  },
});

export const access = (db: Database, readModel: FinancesReadModelFor) => ({
  ...holdingAccess(db, readModel),
  ...priceAccess(db),
});
export type FinancesContext = Context<FinancesDependencies, ReturnType<typeof access>>;
