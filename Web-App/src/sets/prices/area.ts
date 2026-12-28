/** The set prices facade: market price and history of a set and the alerts the account sets on it. */
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as prices from './prices';

export function createSetPrices(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (k: SetsContext) => ({
      ...bindAll(k, prices),
    }),
    inspect,
  );
}

export type SetPricesServices = ReturnType<typeof createSetPrices>;
