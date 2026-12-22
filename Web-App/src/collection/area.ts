import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import * as acquisitions from './acquisitions';
import * as deletion from './deletion';
import * as importJobs from './importJobs';
import * as importUndo from './importUndo';
import { collectionJobKinds } from './jobs';
import { access, type CollectionDependencies, type CollectionContext } from './context';

export type { CollectionDependencies, CollectionContext } from './context';

export function createCollection(a: CollectionDependencies, inspect?: Inspect<CollectionContext>) {
  return buildArea(
    a,
    access,
    (k: CollectionContext) => ({
      ...bindAll(k, acquisitions),
      ...bindAll(k, deletion),
      jobKinds: () => collectionJobKinds(k),
      runImport: bound(k)(importJobs.runImport),
      ...bindAll(k, importUndo, ['undoCsvImport']),
    }),
    inspect,
  );
}

export type CollectionServices = ReturnType<typeof createCollection>;
