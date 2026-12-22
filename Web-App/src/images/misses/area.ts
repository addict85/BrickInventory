/** The image-misses facade: what the CDN does not have, kept per process and in the table, and the
 * gap scan that refreshes it. The service file stays at the root, the demand run reads it too. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import * as imageMisses from '../imageMisses';
import { access, type ImagesContext, type ImagesDependencies } from '../context';

export function createImageMisses(a: ImagesDependencies, inspect?: Inspect<ImagesContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: ImagesContext) => ({
      ...bindAll(k, imageMisses, [
        'forgetMissing',
        'startImageGapScan',
        'stopImageGapScan',
        'isKnownMissing',
        'rememberMissing',
      ]),
    }),
    inspect,
  );
}

export type ImageMissesServices = ReturnType<typeof createImageMisses>;
