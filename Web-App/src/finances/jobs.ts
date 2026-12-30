import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { PricesReload } from './priceItems';
import { reloadPrices } from './reloadPrices';
import { runPriceRefresh } from './priceRun';
import { lookUpBrickowlIds } from './brickowlIds';
import { syncBrickowl } from './brickowlSync';
import { rateJob } from './exchangeRates';
import type { FinancesContext } from './context';

const EMPTY = z.object({});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    exchange_rates: typeof EMPTY;
    prices: typeof EMPTY;
    brickowl: typeof EMPTY;
    brickowl_ids: typeof EMPTY;
  }
}

export function financesJobKinds(k: FinancesContext): JobKindRegistration[] {
  return [
    jobKind({ kind: 'exchange_rates', payload: EMPTY, run: (_n, l) => rateJob(k, undefined, l) }),
    jobKind({
      kind: 'prices',
      payload: EMPTY,
      run: (_n, l) => runPriceRefresh(k, l),
      exclusive: true,
      crossAccount: 'prices of all sets',
      schedule: { minutes: { setting: 'price_job_interval_minutes', preset: 60, atLeast: 5 } },
    }),
    jobKind({
      kind: 'brickowl',
      payload: EMPTY,
      run: (_n, l) => syncBrickowl(k, l),
      exclusive: true,
      // Hourly only to ask what is due: a file that failed gets its second try on the same day.
      schedule: { minutes: { preset: 60 } },
      forgetWhenDone: true,
    }),
    jobKind({
      kind: 'brickowl_ids',
      payload: EMPTY,
      run: (_n, l) => lookUpBrickowlIds(k, l),
      exclusive: true,
      schedule: { minutes: { preset: 60 } },
    }),
    jobKind({
      kind: 'price_refresh',
      payload: PricesReload,
      run: (n, l) => reloadPrices(k, n, l),
      exclusive: true,
    }),
  ];
}
