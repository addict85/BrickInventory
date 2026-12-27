import { jobKind, type JobKindRegistration } from '../jobQueue';
import { CsvImportPayload, runImportFrom } from './importJobs';
import type { CollectionContext } from './context';

/** With `source` an import a request waits on; without it, the set CSV. */
export function collectionJobKinds(k: CollectionContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'csv_import',
      payload: CsvImportPayload,
      discardPayload: true,
      interactive: true,
      run: (n, l, a) => ('source' in n ? runImportFrom(k, n, l, a) : k.setCsvImport.runCsvImportFrom(n, l)),
      givenUp: async (n, error) => {
        if (!('source' in n)) await k.setCsvImport.csvImportGivenUp(n, error);
      },
    }),
  ];
}
