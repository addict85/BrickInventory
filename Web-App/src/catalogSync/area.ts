import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import { ConcurrentRateLimiter } from '../externalSources';
import * as imageState from './imageState';
import * as bricksetQueue from './bricksetQueue';
import * as catalogReconcile from './catalogSync';
import * as minifigsImport from './minifigsImport';
import * as partsImport from './partsImport';
import * as partsEnrichment from './partsEnrichment';
import { catalogSyncJobKinds } from './jobs';
import { access, type CatalogSyncDependencies, type CatalogSyncContext } from './context';

export type { CatalogSyncDependencies, CatalogSyncContext } from './context';

export function createCatalogSync(
  a: Omit<CatalogSyncDependencies, 'compartments' | 'cdnThrottle'>,
  inspect?: Inspect<CatalogSyncContext>,
) {
  const cdnThrottle = new ConcurrentRateLimiter(2, 1000, a.clock);
  return buildArea(
    { ...a, cdnThrottle, compartments: new Compartments() },
    (db: Database) => access(db, a.readContract),
    catalogSyncServices,
    inspect,
  );
}

function imageServices(k: CatalogSyncContext) {
  return {
    ...bindAll(k, imageState, ['fillFromBrickset', 'reloadSetImages', 'backfillThumbnails', 'enterSetImageLocal']),
    imagesFromCatalog: bound(k)(imageState.imagesFromCatalog),
    missingCatalogImages: (setNumbers: string[]) => k.imageState.missingCatalogImages(setNumbers),
    downloadImage: bound(k)(partsEnrichment.downloadImage),
    loadSetImages: bound(k)(partsEnrichment.downloadSetImages),
  };
}

function catalogSyncServices(k: CatalogSyncContext) {
  return {
    ...imageServices(k),
    bricksetList: bound(k)(bricksetQueue.bricksetList),
    syncAllMissing: bound(k)(catalogReconcile.syncAllMissing),
    backfillPartColorsImages: bound(k)(catalogReconcile.backfillPartColorsImages),
    ...bindAll(k, minifigsImport),
    ...bindAll(k, partsImport, ['loadSetParts', 'rememberSetParts', 'enqueueSetPartImages', 'reloadBlNumbers']),
    enrichSetParts: bound(k)(partsEnrichment.enrichSetParts),
    enrichSetMinifigs: bound(k)(partsEnrichment.enrichSetMinifigs),
    jobKinds: (importProcess: string) => catalogSyncJobKinds(k, importProcess),
  };
}

export type CatalogSyncServices = ReturnType<typeof createCatalogSync>;
