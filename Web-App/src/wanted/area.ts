import { bindAll, buildArea, type Inspect } from '../infra/area';
import * as wantedService from './wanted';
import * as wantedListService from './wantedList';
import * as renumber from './repository/renumber';
import { access, type WantedDependencies, type WantedContext } from './context';

export type { WantedDependencies, WantedContext } from './context';

export function createWanted(a: WantedDependencies, inspect?: Inspect<WantedContext>) {
  return buildArea(
    a,
    access,
    (k: WantedContext) => ({
      ...bindAll(k, wantedService, [
        'addWantedItem',
        'removeWantedItem',
        'moveWantedItem',
        'wantedItemsOf',
        'fulfillWantedItem',
        'wantedListCsvChunks',
        'pricesForBothConditions',
        'importWantedListCsv',
      ]),
      ...bindAll(k, wantedListService),
      ...bindAll(k.db, renumber),
    }),
    inspect,
  );
}

export type WantedServices = ReturnType<typeof createWanted>;
