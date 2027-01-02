/** The imports other than the set CSV (which continues row-by-row in csvImportRun.ts).
 * The route submits and waits (runImport). */
import { csvImportReport } from '../contract/csvFormat';
import { WantedCorrection } from '../contract/wanted';
import { DomainError, failDomain } from '../infra/errorTexts';
import { z } from 'zod';
import { JobInterrupted, type JobRow, type JobContext, type Progress } from '../jobQueue';
import { SetCsvPayload } from '../sets';
import { importWantedXml } from './wantedXmlImport';
import type { ImportJournal, ImportRun } from '../infra/importJournal';
import { journalEntry, type JournalSource } from './repository/importJournal';
import type { CollectionContext } from './context';

const ACCOUNT = z.number().int().positive();
const text = z.string();

export const WantedCorrections = z.array(WantedCorrection).max(100_000);

// Payload keys and source values are stored in the job table and read back by the job process after an
// update: renaming one needs a migration of the open jobs (0153 did that for the former German names).
const ImportPayloadSchema = z.discriminatedUnion('source', [
  z.object({ user_id: ACCOUNT, source: z.literal('parts_csv'), input: z.object({ text }) }),
  z.object({ user_id: ACCOUNT, source: z.literal('minifigs_csv'), input: z.object({ text }) }),
  z.object({ user_id: ACCOUNT, source: z.literal('wanted_csv'), input: z.object({ text, owner: ACCOUNT }) }),
  z.object({
    user_id: ACCOUNT,
    source: z.literal('alerts_csv'),
    input: z.object({ text, currency: z.string().min(1).max(8) }),
  }),
  z.object({
    user_id: ACCOUNT,
    source: z.literal('wanted_xml'),
    input: z.object({
      xml: text,
      fileName: z.string().max(200),
      write: z.boolean(),
      viaRebrickable: z.boolean(),
      corrections: WantedCorrections.optional(),
    }),
  }),
]);
export const CsvImportPayload = z.union([ImportPayloadSchema, SetCsvPayload]);

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    csv_import: typeof CsvImportPayload;
  }
}

export type ImportSource = z.input<typeof ImportPayloadSchema>['source'];
/** What the import needs from the source. */
export type ImportInput<Q extends ImportSource> = Extract<z.input<typeof ImportPayloadSchema>, { source: Q }>['input'];

/** The route submits and waits; the import runs in the job process. */
export function runImport<T = Record<string, unknown>, Q extends ImportSource = ImportSource>(
  k: CollectionContext,
  uid: number,
  source: Q,
  input: ImportInput<Q>,
  o: { progress?: (f: Progress) => void; waitMs?: number } = {},
): Promise<T> {
  // tsc doesn't link Q to the union's branch; it's checked when enqueuing.
  const payload = { user_id: uid, source, input: input } as z.input<typeof ImportPayloadSchema>;
  return k.jobTracking.waitForJob<T, 'csv_import'>('csv_import', payload, { ...o, userId: uid });
}

type ImportPayload = z.output<typeof ImportPayloadSchema>;

/** The run is the job: a retried attempt journals under the same id, so its undo takes back every attempt. */
async function journalledRun(k: CollectionContext, uid: number, run: string, source: JournalSource) {
  await k.importJournal.forgetOtherRuns(uid, run);
  let entries = 0;
  const journal: ImportJournal = (db, e) => {
    entries++;
    return journalEntry(db, uid, run, source, e);
  };
  /** For an import whose rows add up (ImportRun). */
  const continued = async (job: JobContext): Promise<ImportRun> => {
    const before = await k.importJournal.rowsOfRun(uid, run);
    entries += before.length;
    const written = new Map<number, boolean>();
    for (const { row_no, created } of before) {
      // Without the row there is no telling what is still missing, and starting over would double the rest.
      if (row_no === null) failDomain('conflict', 'import_partly_written');
      written.set(row_no, created);
    }
    const checkpoint = () => {
      if (job.ended) throw new JobInterrupted();
    };
    return { journal, written, checkpoint };
  };
  return { journal, continued, offer: () => (entries ? { import_id: run } : {}) };
}

async function resultFrom(
  k: CollectionContext,
  n: ImportPayload,
  job: JobContext,
  run: string,
): Promise<Record<string, unknown>> {
  const uid = n.user_id;
  if (n.source === 'wanted_xml') return importWantedXml(k, uid, n.input, job, run);
  const { journal, continued, offer } = await journalledRun(k, uid, run, n.source);
  switch (n.source) {
    case 'parts_csv':
      return { ...csvImportReport(await k.parts.importPartsCsv(uid, n.input.text, await continued(job))), ...offer() };
    case 'minifigs_csv':
      return {
        ...csvImportReport(await k.minifigs.importMinifigsCsv(uid, n.input.text, await continued(job))),
        ...offer(),
      };
    case 'wanted_csv':
      return {
        ...csvImportReport(await k.wanted.importWantedListCsv(n.input.owner, n.input.text, journal)),
        ...offer(),
      };
    case 'alerts_csv':
      return { ...(await k.priceAlerts.alertsFromCsv(uid, n.input.currency, n.input.text, journal)), ...offer() };
  }
}

/** A business error is a result (the request reports it with a code), not a job failure. */
async function runImportJob(k: CollectionContext, n: ImportPayload, job: JobContext, a: JobRow): Promise<void> {
  try {
    await k.jobTracking.setResult(a.id, await resultFrom(k, n, job, String(a.id)));
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    await k.jobTracking.setSlotError(a.id, e);
  }
}

export { runImportJob };
