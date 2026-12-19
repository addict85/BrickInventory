/** The set prices facade: market price and history of a set and the alerts the account sets on it. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as prices from './prices';

export function createSetPrices(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      setPrice: bound(sk)(prices.setPrice),
      readSetAlerts: bound(sk)(prices.readSetAlerts),
      setPriceAlert: bound(sk)(prices.setPriceAlert),
      deletePriceAlert: bound(sk)(prices.deletePriceAlert),
      startAlarmCsvImport: bound(sk)(prices.startAlarmCsvImport),
      setPriceHistory: bound(sk)(prices.setPriceHistory),
    }),
    inspect,
  );
}

export type SetPricesServices = ReturnType<typeof createSetPrices>;
