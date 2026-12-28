/** What the image services receive: access, compartments, jobs, household, external sources and the
 * image works. Separate from area.ts so that a service knows its type without an import cycle. */
import type { ImagesConfig } from '../infra/config';
import { bindAllWithContract, bindAll, bound, type Context } from '../infra/area';
import type { ImagesReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { Database } from '../../db/database';
import type { JobsServices, JobStateServices } from '../jobQueue';
import type { ExternalSourcesServices } from '../externalSources';
import type { HouseholdServices } from '../household';
import * as imageScope from './repository/imageScope';
import * as imageFailures from './repository/imageFailures';
import * as imageMasterCdn from './repository/imageMasterCdn';
import * as imageDemand from './repository/imageDemand';
import type { Clock } from '../infra/clock';

/** Fetch and shrink the set image via the context instead of the import: that way a
 * test replaces network and sharp at the wiring (buildServices) instead of patching modules. */
export interface ImageWorker {
  /** Loads the set image into images/sets; null if it fails (`info.status` names the HTTP code). */
  loadSetImage(url: string, setNumber: string, info?: { status?: number }): Promise<string | null>;
  /** Puts the preview next to the image and returns its path; null if it did not work. */
  createPreview(relPath: string): Promise<string | null>;
}

export interface ImagesDependencies {
  clock: Clock;
  config: Readonly<ImagesConfig>;
  db: Database;
  compartments: Compartments;
  imageWorker: ImageWorker;
  externalSources: ExternalSourcesServices;
  jobQueue: JobsServices;
  jobState: JobStateServices;
  household: HouseholdServices;
  readContract: ImagesReadContract;
}

export const access = (db: Database, l: ImagesReadContract) => ({
  imageScope: {
    ...bindAllWithContract(db, l, imageScope),
  },
  imageFailures: {
    ...bindAll(db, imageFailures),
  },
  imageMasterCdn: {
    ...bindAllWithContract(db, l, imageMasterCdn),
  },
  imageDemand: {
    ...bindAll(db, imageDemand, [
      'rememberImageRequests',
      'deleteOldImageRequests',
      'countImageRequests',
      'deleteAllImageRequests',
      'renumberDemand',
    ]),
    takeImageRequests: bound(db)(imageDemand.takeImageRequestRows),
    enqueueCatalogImages: bound(db)(imageDemand.enqueueCatalogImages),
  },
});
export type ImagesContext = Context<ImagesDependencies, ReturnType<typeof access>>;
