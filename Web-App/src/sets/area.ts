import type { SetsDependencies, SetsContext } from './context';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as acquire from './addSet';
import * as read from './read';
import * as remove from './delete';
import * as setMove from './setMove';
import * as service from './service';
import * as content from './content';
import * as barcode from './barcode';
import { setsJobKinds } from './jobs';
import * as renumber from './renumber';
import { createSetMissing } from './missing';
import { createSetCsvImport } from './csvImport';
import { ownInstructions } from './instructions';
import { createSetPrices } from './prices';
import { createSetChanges } from './changes';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<SetsContext> | undefined;

/** The sets themselves with their own instructions; CSV import and prices are facades of their own. */
export function createSets(a: Omit<SetsDependencies, 'compartments'>, inspect?: InspectFacade) {
  const deps: SetsDependencies = { ...a, compartments: new Compartments() };
  return {
    sets: createSetsCore(deps, inspect?.('sets')),
    setCsvImport: createSetCsvImport(deps, inspect?.('setCsvImport')),
    setPrices: createSetPrices(deps, inspect?.('setPrices')),
    setChanges: createSetChanges(deps, inspect?.('setChanges')),
    setMissing: createSetMissing(deps, inspect?.('setMissing')),
  };
}

function createSetsCore(deps: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    deps,
    () => ({}),
    (sk: SetsContext) => ({
      ...bindAll(sk, acquire, ['setPresent', 'acquireSet', 'setSupplement']),
      ...bindAll(sk, service, ['changeSet', 'setsAsCsv', 'setsCsvChunks']),
      ...bindAll(sk, read, ['readSets', 'readSet']),
      withSetAggregate: bound(sk)(read.withSetAggregate),
      ...bindAll(sk, remove),
      ...bindAll(sk, setMove),
      ...bindAll(sk, content),
      ...bindAll(sk, barcode),
      ...bindAll(sk, renumber, ['repairSetNumbers', 'atAccountRenumbered']),
      ...bindAll(sk, service, ['rebrickableList', 'setBelongsAccount', 'setLocationForSet', 'locationsWithDefault']),
      ...bindAll(sk, ownInstructions, ['deleteInstruction', 'reloadInstructions']),
      // Uploaded files and their bytes: what fileUpload.ts reads as UploadSpace.
      uploads: bindAll(sk, ownInstructions, [
        'rememberInstruction',
        'uploadedBytes',
        'uploadBytesTotal',
        'measureUploads',
      ]),
      jobKinds: () => setsJobKinds(sk),
    }),
    inspect,
  );
}

export type SetsServices = ReturnType<typeof createSets>['sets'];
export type { SetCsvImportServices } from './csvImport';
export type { SetPricesServices } from './prices';
export type { SetChangesServices } from './changes';
export type { SetMissingServices } from './missing';
