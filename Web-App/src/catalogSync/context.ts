/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bindAllWithContract, bindAll, type Context } from '../infra/area';
import type { CatalogSyncReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Database } from '../../db/database';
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
  db: Database;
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

export const access = (db: Database, l: CatalogSyncReadContract) => ({
  csvCatalog: {
    ...bindAll(db, csvCatalog, [
      'catalogImageStatus',
      'inventoryPartsWithoutFallback',
      'inventoryMinifigs',
      'setsWithoutPartCatalog',
    ]),
    ...bindAllWithContract(db, l, csvCatalog, ['manualColorParts']),
  },
  setContent: {
    ...bindAll(db, setContent, ['minifigsOfSetCatalog']),
    ...bindAllWithContract(db, l, setContent, ['partsWithoutBlMapping']),
  },
  partsEnrichment: {
    ...bindAll(db, partsEnrichment, [
      'partsOfInventory',
      'setPartsCatalog',
      'blMappings',
      'minifigsInSetCatalog',
      'imagesWithoutFile',
      'minifigsForSet',
      'partsOfNewestInventories',
      'localImagesWithAddress',
      'lockConnection',
    ]),
  },
  imageState: {
    ...bindAll(db, imageState, [
      'setsWithMissingCatalogImages',
      'localCatalogImages',
      'partImages',
      'minifigImages',
      'missingCatalogImages',
      'setNames',
    ]),
    ...bindAllWithContract(db, l, imageState, [
      'manualPartsWithoutImage',
      'minifigsWithoutImage',
      'setImagesWithoutFile',
    ]),
  },
});
export type CatalogSyncContext = Context<CatalogSyncDependencies, ReturnType<typeof access>>;
