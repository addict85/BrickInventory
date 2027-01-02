import { z } from 'zod';
import { type ImportResult, JobInterrupted, type JobContext } from '../../jobQueue';
import { acquireSet } from '../addSet';
import { errorMessage } from '../../infra/error';
import { DomainError, errorText, ERRORS, type ErrorCode } from '../../infra/errorTexts';
import type { SetsContext } from '../context';
import { log } from '../../infra/log';

/** After every set the state is in import_status; a restart continues
 * there. If `current` is still set after a crash, it is uncertain whether the set
 * was booked — it is not booked again but reported. */
const CsvRowSchema = z.object({
  sn: z.string(),
  qty: z.number().int(),
  purchasePrice: z.number().nullable(),
  condition: z.string().nullable(),
  acquiredAt: z.string().nullable(),
  missing: z.string().optional(),
  // Line of the file and, if it already failed while reading, why: the result then names it in its place.
  row: z.number().int().optional(),
  source: z.record(z.string(), z.string()).optional(),
  error: z
    .object({
      code: z.enum(Object.keys(ERRORS) as [ErrorCode, ...ErrorCode[]]),
      vars: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
    })
    .optional(),
});
/** Part of the kind 'csv_import', which the collection registers (src/collection/jobs.ts). */
export const SetCsvPayload = z.object({
  user_id: z.number().int().positive(),
  run: z.string().min(1),
  rows: z.array(CsvRowSchema),
});
type CsvPayload = z.output<typeof SetCsvPayload>;
type CsvRow = CsvPayload['rows'][number];

async function importRow(k: SetsContext, entry: CsvRow, userId: number, run: string): Promise<ImportResult> {
  const where = entry.row ? { row: entry.row } : {};
  // Only a failed row carries what the file said: it is the one to be corrected and read in again.
  const source = entry.source ? { source: entry.source } : {};
  if (entry.error) {
    const { code, vars } = entry.error;
    return {
      set_number: entry.sn,
      ...where,
      ...source,
      success: false,
      code,
      ...(Object.keys(vars).length ? { vars } : {}),
      error: errorText(code, 'de', vars),
    };
  }
  const result = await bookRow(k, entry, userId, run);
  return { ...result, ...where, ...(result.success ? {} : source) };
}

/** Without network (acquireSet); the deadline only catches a stuck database. After a
 * timeout the attempt may still book, hence no retry. */
async function bookRow(k: SetsContext, row: CsvRow, userId: number, run: string): Promise<ImportResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const r = await Promise.race([
      acquireSet(k, {
        requester: userId,
        setNumber: row.sn,
        quantity: row.qty,
        purchasePrice: row.purchasePrice,
        condition: row.condition,
        recordedAt: row.acquiredAt,
        ...(row.missing ? { missing: row.missing } : {}),
        ifPresent: 'top_up',
        rework: 'csv',
        importRun: run,
      }),
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error('Timeout')), k.config.csvRowDeadlineMs);
      }),
    ]).finally(() => clearTimeout(timer));
    return {
      set_number: row.sn,
      success: true,
      action: r.action,
      quantity: row.qty,
      ...(r.action === 'added' && r.catalog_pending ? { catalog_pending: true } : {}),
    };
  } catch (e) {
    return rowFailed(row, e);
  }
}

/** The result carries a code and its sentence; what a database or a library says stays in the log. */
function rowFailed(row: CsvRow, e: unknown): ImportResult {
  const msg = errorMessage(e);
  const isWarning = msg.includes('Timeout');
  log[isWarning ? 'warn' : 'error'](`CSV: ${row.sn} ${isWarning ? 'WARNING' : 'FAILED'}: ${msg}`);
  const vars = e instanceof DomainError ? e.vars : undefined;
  const known: ErrorCode = isWarning ? 'import_timeout' : 'internal_error';
  const code = e instanceof DomainError ? e.code : known;
  return {
    set_number: row.sn,
    success: false,
    error: errorText(code, 'de', vars),
    isWarning,
    code,
    ...(vars ? { vars } : {}),
  };
}

/** The row a restart caught in the middle: booked or not, nobody knows, so it is named with its values. */
const interrupted = ({ sn, row, source }: CsvRow): ImportResult => ({
  set_number: sn,
  ...(row ? { row } : {}),
  ...(source ? { source } : {}),
  success: false,
  isWarning: true,
  code: 'import_row_interrupted',
  error: errorText('import_row_interrupted', 'de'),
});

async function runSetCsvImport(k: SetsContext, n: CsvPayload, job: JobContext): Promise<void> {
  const userId = Number(n.user_id),
    run = String(n.run),
    rows = n.rows ?? [];
  const state = await k.jobTracking.setImportProgress(userId, run);
  if (!state) return;
  const results = state.results;
  const write = () =>
    k.jobTracking.jobUpdate(userId, { done: results.length, results: JSON.stringify(results), current: null }, run);

  if (state.current && results.length < rows.length) {
    results.push(interrupted(rows[results.length]!));
    if (!(await write())) return;
  }
  for (let i = results.length; i < rows.length; i++) {
    if (job.ended) throw new JobInterrupted();
    const row = rows[i]!;
    // Aborted, superseded or assigned elsewhere: stop without writing into foreign rows.
    if (!(await job.heartbeat()) || !(await k.jobTracking.jobUpdate(userId, { current: row.sn }, run))) return;
    await k.jobTracking.reportJobStatus(userId);
    results.push(await importRow(k, row, userId, run));
    if (!(await write())) return;
    await k.jobTracking.reportJobStatus(userId);
  }
  await k.jobTracking.jobUpdate(userId, { status: 'done', current: null }, run);
  await k.jobTracking.reportJobStatus(userId);
  log.info(
    `CSV import done: ${results.filter(r => r.success).length} ok, ${results.filter(r => !r.success).length} errors`,
  );
}

/** The status line shows the error instead of running forever. */
async function csvImportGivenUp(k: SetsContext, n: CsvPayload, error: string): Promise<void> {
  log.error(`CSV import fatal error: ${error}`);
  await k.jobTracking.jobUpdate(Number(n.user_id), { status: 'error', error: error, current: null }, String(n.run));
  await k.jobTracking.reportJobStatus(Number(n.user_id));
}

export { runSetCsvImport, csvImportGivenUp };
