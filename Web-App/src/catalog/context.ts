/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bindAllWithContract, bindAll, bound, type Context } from '../infra/area';
import type { CatalogReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Database } from '../../db/database';
import type { ExternalSourcesServices } from '../externalSources';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { ImagesServices } from '../images';
import * as blMapping from './repository/blMapping';
import * as boMapping from './repository/boMapping';
import * as catalogCache from './repository/catalogCache';
import * as catalogMaster from './repository/catalogMaster';
import * as catalogSearch from './repository/catalogSearch';
import * as rebrickableCache from './repository/rebrickableCache';
import type { Clock } from '../infra/clock';

export interface CatalogDependencies {
  clock: Clock;
  db: Database;
  compartments: Compartments;
  /** Clients, quota and throttles of this set of services (src/externalSources). */
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  settings: SettingsServices;
  household: HouseholdServices;
  readContract: CatalogReadContract;
}

/** BrickLink mapping and the fetch cache. */
const mappingAccess = (db: Database) => ({
  blMapping: {
    ...bindAll(db, blMapping, [
      'writeBlNumber',
      'writeBlNumberOwn',
      'differingNumber',
      'effectiveNumber',
      'effectiveNumbers',
      'writeBlColorNumbers',
      'blColorNumbers',
    ]),
  },
  boMapping: {
    ...bindAll(db, boMapping),
  },
  catalogCache: {
    ...bindAll(db, catalogCache),
  },
});

/** Master data, search, cache and contents of the sets. */
const masterAccess = (db: Database, l: CatalogReadContract) => ({
  catalogMaster: {
    ...bindAll(db, catalogMaster, ['inventoryByCandidates', 'loadedColors', 'partFromCatalog', 'minifigFromCatalog']),
  },
  catalogSearch: {
    ...bindAll(db, catalogSearch, ['themes', 'setsPerTheme', 'yearRange', 'setsPerYear']),
    ...bindAllWithContract(db, l, catalogSearch, ['setsPerYearFiltered', 'catalogCount', 'catalogRows', 'catalogRow']),
    catalogSortKey: catalogSearch.catalogSortKey,
    catalogKeyLength: catalogSearch.catalogKeyLength,
    catalogEmpty: bound(db)(catalogSearch.catalogEmpty),
    minifigsInInventory: bound(db)(catalogSearch.minifigsOfInventory),
  },
  rebrickableCache: {
    ...bindAll(db, rebrickableCache),
  },
});

export const access = (db: Database, l: CatalogReadContract) => ({
  ...mappingAccess(db),
  ...masterAccess(db, l),
});
export type CatalogContext = Context<CatalogDependencies, ReturnType<typeof access>>;
