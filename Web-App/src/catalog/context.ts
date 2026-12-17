/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bound, withContract, type Context } from '../infra/area';
import type { CatalogReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Db } from '../../db/database';
import type { ExternalSourcesServices } from '../externalSources';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { ImagesServices } from '../images';
import * as blMapping from './repository/blMapping';
import * as catalogCache from './repository/catalogCache';
import * as catalogMaster from './repository/catalogMaster';
import * as catalogSearch from './repository/catalogSearch';
import * as rebrickableCache from './repository/rebrickableCache';
import type { Clock } from '../infra/clock';

export interface CatalogDependencies {
  clock: Clock;
  db: Db;
  compartments: Compartments;
  /** Clients, quota and throttles of this set of services (src/externalSources). */
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  settings: SettingsServices;
  household: HouseholdServices;
  readContract: CatalogReadContract;
}

/** BrickLink mapping and the fetch cache. */
const mappingAccess = (db: Db) => ({
  blMapping: {
    writeBlNumber: bound(db)(blMapping.writeBlNumber),
    writeBlNumberOwn: bound(db)(blMapping.writeBlNumberOwn),
    differingNumber: bound(db)(blMapping.differingNumber),
    effectiveNumber: bound(db)(blMapping.effectiveNumber),
    effectiveNumbers: bound(db)(blMapping.effectiveNumbers),
    writeBlColorNumbers: bound(db)(blMapping.writeBlColorNumbers),
    blColorNumbers: bound(db)(blMapping.blColorNumbers),
  },
  catalogCache: {
    catalogEntryTo: bound(db)(catalogCache.catalogEntryTo),
    setInCatalog: bound(db)(catalogCache.setInCatalog),
    rememberBricklinkKind: bound(db)(catalogCache.rememberBricklinkKind),
    emptySubsetsCache: bound(db)(catalogCache.emptySubsetsCache),
    emptyCatalogCache: bound(db)(catalogCache.emptyCatalogCache),
    cacheNumbers: bound(db)(catalogCache.cacheNumbers),
    setBlTypes: bound(db)(catalogCache.setBlTypes),
    rememberBlType: bound(db)(catalogCache.rememberBlType),
  },
});

/** Master data, search, cache and contents of the sets. */
const masterAccess = (db: Db, l: CatalogReadContract) => ({
  catalogMaster: {
    inventoryAfterCandidates: bound(db)(catalogMaster.inventoryAfterCandidates),
    loadedColors: bound(db)(catalogMaster.loadedColors),
    partFromCatalog: bound(db)(catalogMaster.partFromCatalog),
    minifigFromCatalog: bound(db)(catalogMaster.minifigFromCatalog),
  },
  catalogSearch: {
    themes: bound(db)(catalogSearch.themes),
    setsPerTheme: bound(db)(catalogSearch.setsPerTheme),
    yearRange: bound(db)(catalogSearch.yearRange),
    setsPerYear: bound(db)(catalogSearch.setsPerYear),
    setsPerYearFiltered: withContract(db, l)(catalogSearch.setsPerYearFiltered),
    catalogCount: withContract(db, l)(catalogSearch.catalogCount),
    catalogRows: withContract(db, l)(catalogSearch.catalogRows),
    catalogRow: withContract(db, l)(catalogSearch.catalogRow),
    catalogSortKey: catalogSearch.catalogSortKey,
    catalogKeyLength: catalogSearch.catalogKeyLength,
    catalogEmpty: bound(db)(catalogSearch.catalogEmpty),
    minifigsInInventory: bound(db)(catalogSearch.minifigsOfInventory),
  },
  rebrickableCache: {
    catalogSetTo: bound(db)(rebrickableCache.catalogSetTo),
    rememberUnknownSet: bound(db)(rebrickableCache.rememberUnknownSet),
    rememberSet: bound(db)(rebrickableCache.rememberSet),
    partListFromCache: bound(db)(rebrickableCache.partListFromCache),
    rememberPartList: bound(db)(rebrickableCache.rememberPartList),
    minifigsPartsFromCache: bound(db)(rebrickableCache.minifigsPartsFromCache),
    rememberMinifigsParts: bound(db)(rebrickableCache.rememberMinifigsParts),
    inventoryParts: bound(db)(rebrickableCache.inventoryParts),
  },
});

export const access = (db: Db, l: CatalogReadContract) => ({
  ...mappingAccess(db),
  ...masterAccess(db, l),
});
export type CatalogContext = Context<CatalogDependencies, ReturnType<typeof access>>;
