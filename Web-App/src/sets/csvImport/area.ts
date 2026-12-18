/** The CSV import facade: start, follow, cancel and undo an import of sets, and its job run. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as csvImport from './csvImport';
import * as csvImportRun from './csvImportRun';

export function createSetCsvImport(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      startSetCsvImport: bound(sk)(csvImport.startSetCsvImport),
      cancelSetCsvImport: bound(sk)(csvImport.cancelSetCsvImport),
      undoSetCsvImport: bound(sk)(csvImport.undoSetCsvImport),
      csvImportState: bound(sk)(csvImport.csvImportState),
      csvImportStatusForStream: bound(sk)(csvImport.csvImportStatusForStream),
      subscribeCsvImportStatus: bound(sk)(csvImport.subscribeCsvImportStatus),
      runCsvImportFrom: bound(sk)(csvImportRun.runCsvImportFrom),
      csvImportGivenUp: bound(sk)(csvImportRun.csvImportGivenUp),
    }),
    inspect,
  );
}

export type SetCsvImportServices = ReturnType<typeof createSetCsvImport>;
