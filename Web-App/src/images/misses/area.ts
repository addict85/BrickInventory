/** The image-misses facade: what the CDN does not have, kept per process and in the table, and the
 * gap scan that refreshes it. The service file stays at the root, the demand run reads it too. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import * as imageMisses from '../imageMisses';
import { access, type ImagesContext, type ImagesDependencies } from '../context';

export function createImageMisses(a: ImagesDependencies, inspect?: Inspect<ImagesContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: ImagesContext) => ({
      forgetMissing: bound(k)(imageMisses.forgetMissing),
      startImageGapScan: bound(k)(imageMisses.startImageGapScan),
      stopImageGapScan: bound(k)(imageMisses.stopImageGapScan),
      isKnownMissing: bound(k)(imageMisses.isKnownMissing),
      rememberMissing: bound(k)(imageMisses.rememberMissing),
    }),
    inspect,
  );
}

export type ImageMissesServices = ReturnType<typeof createImageMisses>;
