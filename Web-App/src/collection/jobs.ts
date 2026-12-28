import { jobKind, type JobKindRegistration } from '../jobQueue';
import { CsvImportPayload, runImportJob } from './importJobs';
import type { CollectionContext } from './context';

/** With `source` an import a request waits on; without it, the set CSV. */
export function collectionJobKinds(k: CollectionContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'csv_import',
      payload: CsvImportPayload,
      discardPayload: true,
      interactive: true,
      run: (n, l, a) => ('source' in n ? runImportJob(k, n, l, a) : k.setCsvImport.runSetCsvImport(n, l)),
      givenUp: async (n, error) => {
        if (!('source' in n)) await k.setCsvImport.csvImportGivenUp(n, error);
      },
    }),
  ];
}
