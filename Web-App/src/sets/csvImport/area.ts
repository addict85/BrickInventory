/** The CSV import facade: start, follow, cancel and undo an import of sets, and its job run. */
import { bindAll, bound, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as csvImport from './csvImport';
import * as csvImportRun from './csvImportRun';

export function createSetCsvImport(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (k: SetsContext) => ({
      ...bindAll(k, csvImport, [
        'startSetCsvImport',
        'cancelSetCsvImport',
        'undoSetCsvImport',
        'csvImportState',
        'csvImportStatusForStream',
        'subscribeCsvImportStatus',
      ]),
      runSetCsvImport: bound(k)(csvImportRun.runSetCsvImport),
      csvImportGivenUp: bound(k)(csvImportRun.csvImportGivenUp),
    }),
    inspect,
  );
}

export type SetCsvImportServices = ReturnType<typeof createSetCsvImport>;
