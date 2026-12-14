/** The area's factory: services as a closure over k (buildArea, src/infra/area.ts). */
import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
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
    (db: Db) => access(db, a.readContract),
    catalogSyncServices,
    inspect,
  );
}

function imageServices(k: CatalogSyncContext) {
  return {
    fillFromBrickset: bound(k)(imageState.fillFromBrickset),
    reloadSetImages: bound(k)(imageState.reloadSetImages),
    backfillThumbnails: bound(k)(imageState.backfillThumbnails),
    enterSetImageLocal: bound(k)(imageState.enterSetImageLocal),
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
    minifigsFromCatalog: bound(k)(minifigsImport.minifigsFromCatalog),
    loadSetMinifigs: bound(k)(minifigsImport.loadSetMinifigs),
    rememberSetMinifigs: bound(k)(minifigsImport.rememberSetMinifigs),
    loadSetParts: bound(k)(partsImport.loadSetParts),
    rememberSetParts: bound(k)(partsImport.rememberSetParts),
    enqueueSetPartImages: bound(k)(partsImport.enqueueSetPartImages),
    reloadBlNumbers: bound(k)(partsImport.reloadBlNumbers),
    enrichSetParts: bound(k)(partsEnrichment.enrichSetParts),
    enrichSetMinifigs: bound(k)(partsEnrichment.enrichSetMinifigs),
    jobKinds: (importProcess: string) => catalogSyncJobKinds(k, importProcess),
  };
}

export type CatalogSyncServices = ReturnType<typeof createCatalogSync>;
