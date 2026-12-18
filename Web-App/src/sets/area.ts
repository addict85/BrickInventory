import type { SetsDependencies, SetsContext } from './context';
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as acquire from './addSet';
import * as read from './read';
import * as remove from './delete';
import * as setMove from './setMove';
import * as service from './service';
import * as content from './content';
import * as barcode from './barcode';
import { setsJobKinds } from './jobs';
import * as setsRepo from './repository/sets';
import * as renumber from './renumber';
import { createSetCsvImport } from './csvImport';
import { createSetInstructions } from './instructions';
import { createSetPrices } from './prices';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<SetsContext> | undefined;

/** The sets themselves; CSV import, prices and own instructions are facades of their own. */
export function createSets(a: Omit<SetsDependencies, 'compartments'>, inspect?: InspectFacade) {
  const deps: SetsDependencies = { ...a, compartments: new Compartments() };
  return {
    sets: createSetsCore(deps, inspect?.('sets')),
    setCsvImport: createSetCsvImport(deps, inspect?.('setCsvImport')),
    setPrices: createSetPrices(deps, inspect?.('setPrices')),
    setInstructions: createSetInstructions(deps, inspect?.('setInstructions')),
  };
}

function createSetsCore(deps: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    deps,
    () => ({}),
    (sk: SetsContext) => ({
      setPresent: bound(sk)(acquire.setPresent),
      setsOfAccount: bound(sk.db, setsRepo.setsOfAccount),
      acquireSet: bound(sk)(acquire.acquireSet),
      setSupplement: bound(sk)(acquire.setSupplement),
      changeSet: bound(sk)(service.changeSet),
      setsAsCsv: bound(sk)(service.setsAsCsv),
      readSets: bound(sk)(read.readSets),
      readSet: bound(sk)(read.readSet),
      withSetAggregate: bound(sk)(read.withSetAggregate),
      deleteSet: bound(sk)(remove.deleteSet),
      deleteSetFor: bound(sk)(remove.deleteSetFor),
      deleteSetRows: bound(sk)(remove.deleteSetRows),
      moveSet: bound(sk)(setMove.moveSet),
      setEntriesReassign: bound(sk)(setMove.setEntriesReassign),
      setInfo: bound(sk)(content.setInfo),
      setInfoForAccount: bound(sk)(content.setInfoForAccount),
      minifigListForSet: bound(sk)(content.minifigListForSet),
      importPartsForSet: bound(sk)(content.importPartsForSet),
      partListWithEnrichment: bound(sk)(content.partListWithEnrichment),
      findSetByBarcode: bound(sk)(barcode.findSetByBarcode),
      repairSetNumbers: bound(sk)(renumber.repairSetNumbers),
      atAccountRenumbered: bound(sk)(renumber.atAccountRenumbered),
      rebrickableList: bound(sk)(service.rebrickableList),
      setBelongsAccount: bound(sk)(service.setBelongsAccount),
      setLocationForSet: bound(sk)(service.setLocationForSet),
      locationsWithDefault: bound(sk)(service.locationsWithDefault),
      jobKinds: () => setsJobKinds(sk),
    }),
    inspect,
  );
}

export type SetsServices = ReturnType<typeof createSets>['sets'];
export type { SetCsvImportServices } from './csvImport';
export type { SetPricesServices } from './prices';
export type { SetInstructionsServices } from './instructions';
