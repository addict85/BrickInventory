/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bound, withContract, type Context } from '../infra/area';
import type { CatalogSyncReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Db } from '../../db/database';
import type { ConcurrentRateLimiter, ExternalSourcesServices } from '../externalSources';
import type { JobsServices } from '../jobQueue';
import type { SettingsServices } from '../settings';
import type { ImagesServices } from '../images';
import type { CatalogServices } from '../catalog';
import * as imageState from './repository/imageState';
import * as csvCatalog from './repository/csvCatalog';
import * as setContent from './repository/setContent';
import * as partsEnrichment from './repository/partsEnrichment';
import type { Clock } from '../infra/clock';

export interface CatalogSyncDependencies {
  clock: Clock;
  db: Db;
  compartments: Compartments;
  /** Clients, quota and throttles of this set of services (src/externalSources). */
  externalSources: ExternalSourcesServices;
  /** At most two image fetches from the CDN at a time, one per set of services. */
  cdnThrottle: ConcurrentRateLimiter;
  images: ImagesServices;
  settings: SettingsServices;
  jobQueue: JobsServices;
  /** The master data the sync writes into: parts, figures, BrickLink numbers. */
  catalog: CatalogServices;
  readContract: CatalogSyncReadContract;
}

export const access = (db: Db, l: CatalogSyncReadContract) => ({
  csvCatalog: {
    catalogImageStatus: bound(db)(csvCatalog.catalogImageStatus),
    inventoryPartsWithoutFallback: bound(db)(csvCatalog.inventoryPartsWithoutFallback),
    inventoryMinifigs: bound(db)(csvCatalog.inventoryMinifigs),
    setsWithoutPartCatalog: bound(db)(csvCatalog.setsWithoutPartCatalog),
    manualColorParts: withContract(db, l)(csvCatalog.manualColorParts),
    replacePartColorsImage: bound(db)(csvCatalog.replacePartColorsImage),
  },
  setContent: {
    minifigsOfSetCatalog: bound(db)(setContent.minifigsOfSetCatalog),
    partsWithoutBlMapping: withContract(db, l)(setContent.partsWithoutBlMapping),
  },
  partsEnrichment: {
    partsOfInventory: bound(db)(partsEnrichment.partsOfInventory),
    setPartsCatalog: bound(db)(partsEnrichment.setPartsCatalog),
    blMappings: bound(db)(partsEnrichment.blMappings),
    minifigsInSetCatalog: bound(db)(partsEnrichment.minifigsInSetCatalog),
    imagesWithoutFile: bound(db)(partsEnrichment.imagesWithoutFile),
    minifigsOfSets: bound(db)(partsEnrichment.minifigsOfSets),
    inventoriesTheMinifigs: bound(db)(partsEnrichment.inventoriesTheMinifigs),
    localImagesWithAddress: bound(db)(partsEnrichment.localImagesWithAddress),
    forgetLocalImage: bound(db)(partsEnrichment.forgetLocalImage),
    lockConnection: bound(db)(partsEnrichment.lockConnection),
  },
  imageState: {
    setsWithMissingCatalogImages: bound(db)(imageState.setsWithMissingCatalogImages),
    manualPartsWithoutImage: withContract(db, l)(imageState.manualPartsWithoutImage),
    minifigsWithoutImage: withContract(db, l)(imageState.minifigsWithoutImage),
    setImagesWithoutFile: withContract(db, l)(imageState.setImagesWithoutFile),
    rememberSetImageLocal: bound(db)(imageState.rememberSetImageLocal),
    localCatalogImages: bound(db)(imageState.localCatalogImages),
    partImages: bound(db)(imageState.partImages),
    minifigImages: bound(db)(imageState.minifigImages),
    fillSetGaps: bound(db)(imageState.fillSetGaps),
    missingCatalogImages: bound(db)(imageState.missingCatalogImages),
    setNames: bound(db)(imageState.setNames),
  },
});
export type CatalogSyncContext = Context<CatalogSyncDependencies, ReturnType<typeof access>>;
