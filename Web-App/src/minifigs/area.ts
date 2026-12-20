import { bindAll, bound, buildArea, readsTogether, type Inspect } from '../infra/area';
import * as queries from './queries';
import * as service from './service';
import * as manualMinifigs from './manualMinifigs';
import { access, type MinifigsDependencies, type MinifigsContext } from './context';

export type { MinifigsDependencies, MinifigsContext } from './context';

export function createMinifigs(a: MinifigsDependencies, inspect?: Inspect<MinifigsContext>) {
  return buildArea(
    a,
    access,
    (k: MinifigsContext) => ({
      readMinifigs: bound(k)(readsTogether(queries.readMinifigs)),
      minifigStats: bound(k)(queries.computeMinifigStats),
      ...bindAll(k, queries, ['readManualMinifigs']),
      ...bindAll(k, service),
      ...bindAll(k, manualMinifigs, ['addManualMinifig', 'updateManualMinifig']),
      guardedMinifigWrite: bound(k)(manualMinifigs.guardedMinifigWrite),
      minifigStillAt: bound(k)(manualMinifigs.minifigStillAt),
      minifigAcquisitions: bound(k)(manualMinifigs.minifigAcquisitionsInScope),
      importMinifigsCsv: bound(k)(manualMinifigs.importMinifigsCsv),
    }),
    inspect,
  );
}

export type MinifigsServices = ReturnType<typeof createMinifigs>;
