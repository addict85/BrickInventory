/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bound, withContract, type Context } from '../infra/area';
import type { CatalogSyncReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Db } from '../../db/database';
import type { ConcurrentRateLimiter, ExternalSourcesServices } from '../externalSources';
import type { JobsServices, JobStateServices } from '../jobQueue';
import type { SettingsServices } from '../settings';
import type { ImageMissesServices, ImagesServices } from '../images';
import type { CatalogServices, BricklinkServices, CatalogPiecesServices } from '../catalog';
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
  imageMisses: ImageMissesServices;
  settings: SettingsServices;
  jobQueue: JobsServices;
  jobState: JobStateServices;
  /** The master data the sync writes into: parts, figures, BrickLink numbers. */
  catalog: CatalogServices;
  catalogPieces: CatalogPiecesServices;
  bricklink: BricklinkServices;
  readContract: CatalogSyncReadContract;
}

export const access = (db: Db, l: CatalogSyncReadContract) => ({
  csvCatalog: {
    catalogImageStatus: bound(db)(csvCatalog.catalogImageStatus),
    inventoryPartsWithoutFallback: bound(db)(csvCatalog.inventoryPartsWithoutFallback),
    inventoryMinifigs: bound(db)(csvCatalog.inventoryMinifigs),
    setsWithoutPartCatalog: bound(db)(csvCatalog.setsWithoutPartCatalog),
    manualColorParts: withContract(db, l)(csvCatalog.manualColorParts),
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
    minifigsForSet: bound(db)(partsEnrichment.minifigsForSet),
    partsOfNewestInventories: bound(db)(partsEnrichment.partsOfNewestInventories),
    localImagesWithAddress: bound(db)(partsEnrichment.localImagesWithAddress),
    lockConnection: bound(db)(partsEnrichment.lockConnection),
  },
  imageState: {
    setsWithMissingCatalogImages: bound(db)(imageState.setsWithMissingCatalogImages),
    manualPartsWithoutImage: withContract(db, l)(imageState.manualPartsWithoutImage),
    minifigsWithoutImage: withContract(db, l)(imageState.minifigsWithoutImage),
    setImagesWithoutFile: withContract(db, l)(imageState.setImagesWithoutFile),
    localCatalogImages: bound(db)(imageState.localCatalogImages),
    partImages: bound(db)(imageState.partImages),
    minifigImages: bound(db)(imageState.minifigImages),
    missingCatalogImages: bound(db)(imageState.missingCatalogImages),
    setNames: bound(db)(imageState.setNames),
  },
});
export type CatalogSyncContext = Context<CatalogSyncDependencies, ReturnType<typeof access>>;
