/** The images' factory. Their state (buffers, queues, counters) lives in the compartments
 * of this set of services, not in the module: two sets in one process share nothing. */
import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as imageDemandService from './imageDemand';
import * as imageDemandRun from './imageDemandRun';
import { imagesJobKinds } from './jobs';
import { createImageMisses } from './misses';
import * as imageScopeService from './imageScope';
import * as imageLookup from './imageLookup';
import * as proxyThumbs from './proxyThumbs';
import * as imgCacheServe from './imgCacheServe';
import * as imageFile from './imageFile';
import * as fitPreviews from './fitPreviews';
import { downloadSetImage } from './setImages';
import { previewFrom } from './thumbs';
import { access, type ImageWorker, type ImagesDependencies, type ImagesContext } from './context';

export type { ImageWorker, ImagesDependencies, ImagesContext } from './context';

/** Without `imageWorker` the real one; a test passes its own (startup/wiring.ts buildServices). */
/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<ImagesContext> | undefined;

export function createImages(
  a: Omit<ImagesDependencies, 'compartments' | 'imageWorker'> & { imageWorker?: ImageWorker | undefined },
  inspect?: InspectFacade,
) {
  const imageWorker = a.imageWorker ?? {
    loadSetImage: (url: string, sn: string, info?: { status?: number }) => downloadSetImage(a, url, sn, info),
    createPreview: previewFrom,
  };
  const deps: ImagesDependencies = { ...a, imageWorker, compartments: new Compartments() };
  return {
    images: createImagesCore(deps, inspect?.('images')),
    imageMisses: createImageMisses(deps, inspect?.('imageMisses')),
  };
}

function createImagesCore(deps: ImagesDependencies, inspect?: Inspect<ImagesContext>) {
  return buildArea(
    deps,
    (db: Db) => access(db, deps.readContract),
    (k: ImagesContext) => ({
      /** Limits of the image proxy and the cache from the passed configuration. */
      imageLimits: () => ({
        cacheMaxBytes: k.config.imageCacheMaxMb * 1024 * 1024,
        fetchesPerMinute: k.config.imageFetchesPerMinute,
      }),
      deleteExpired: bound(k)(imageDemandService.deleteExpired),
      catalogImagesReserve: bound(k)(imageDemandService.catalogImagesReserve),
      openImageDemand: bound(k)(imageDemandService.openImageDemand),
      emptyImageDemand: bound(k)(imageDemandService.emptyImageDemand),
      imageDemandKick: bound(k)(imageDemandService.imageDemandKick),
      rememberUsed: bound(k)(imageDemandService.rememberUsed),
      imageOnceReserve: bound(k)(imageDemandService.imageOnceReserve),
      jobKinds: () => imagesJobKinds(k),
      startImageDemand: bound(k)(imageDemandRun.setUpImageDemand),
      stopImageDemand: bound(k)(imageDemandRun.stopImageDemand),
      atSetImageLoaded: bound(k)(imageDemandService.atSetImageLoaded),
      reportSetImageLoaded: bound(k)(imageDemandService.reportSetImageLoaded),
      renumberImageDemand: k.imageDemand.renumberDemand,
      // Looked up at call time: a test replaces parts of the image works after construction.
      loadSetImage: (...a: Parameters<ImageWorker['loadSetImage']>) => k.imageWorker.loadSetImage(...a),
      createPreview: (relPath: string) => k.imageWorker.createPreview(relPath),
      instructionReleased: bound(k)(imageScopeService.instructionReleased),
      setNumberInScope: bound(k)(imageScopeService.setNumberInScope),
      cdnForMissingImage: bound(k)(imageLookup.cdnForMissingImage),
      queueThumb: bound(k)(proxyThumbs.queueThumb),
      cacheHit: bound(k)(imgCacheServe.cacheHit),
      cleanImageCacheOn: imgCacheServe.cleanImageCacheOn,
      rememberCacheGrowth: (bytes: number) =>
        imgCacheServe.rememberCacheGrowth(bytes, k.config.imageCacheMaxMb * 1024 * 1024, k.clock.now()),
      loadImage: bound(k)(imageFile.loadImage),
      fitTailoredPreviews: (local: { web: string; file: string }[]) => fitPreviews.fitTailoredPreviews(k, local),
      openImage: (...x: Parameters<ImagesContext['externalSources']['sources']['openImage']>) =>
        k.externalSources.sources.openImage(...x),
    }),
    inspect,
  );
}

export type ImagesServices = ReturnType<typeof createImages>['images'];
export type { ImageMissesServices } from './misses';
