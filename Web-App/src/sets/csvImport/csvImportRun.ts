import { z } from 'zod';
import { type ImportResult, JobInterrupted, type JobContext } from '../../jobQueue';
import { acquireSet } from '../addSet';
import { errorMessage } from '../../infra/error';
import { DomainError, errorText, type ErrorCode } from '../../infra/errorTexts';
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
  error: z
    .object({ code: z.enum(['csv_quantity_invalid', 'csv_no_set_number']), value: z.string().optional() })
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

async function importRow(sk: SetsContext, entry: CsvRow, userId: number, run: string): Promise<ImportResult> {
  const where = entry.row ? { row: entry.row } : {};
  if (entry.error) {
    const vars = entry.error.value !== undefined ? { value: entry.error.value } : undefined;
    return {
      set_number: entry.sn,
      ...where,
      success: false,
      code: entry.error.code,
      ...(vars ? { vars } : {}),
      error: errorText(entry.error.code, 'de', vars),
    };
  }
  return { ...(await bookRow(sk, entry, userId, run)), ...where };
}

/** Without network (acquireSet); the deadline only catches a stuck database. After a
 * timeout the attempt may still book, hence no retry. */
async function bookRow(sk: SetsContext, row: CsvRow, userId: number, run: string): Promise<ImportResult> {
  let alarm: NodeJS.Timeout | undefined;
  try {
    const r = await Promise.race([
      acquireSet(sk, {
        requester: userId,
        setNumber: row.sn,
        quantity: row.qty,
        purchasePrice: row.purchasePrice,
        condition: row.condition,
        recordedAt: row.acquiredAt,
        ...(row.missing ? { missing: row.missing } : {}),
        ifPresent: 'aufstocken',
        rework: 'csv',
        importRun: run,
      }),
      new Promise<never>((_, rej) => {
        alarm = setTimeout(() => rej(new Error('Timeout')), sk.config.csvRowDeadlineMs);
      }),
    ]).finally(() => clearTimeout(alarm));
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

function rowFailed(row: CsvRow, e: unknown): ImportResult {
  const msg = errorMessage(e);
  const isWarning = msg.includes('Timeout');
  log[isWarning ? 'warn' : 'error'](`CSV: ${row.sn} ${isWarning ? 'WARNING' : 'FAILED'}: ${msg}`);
  const code: ErrorCode | undefined = e instanceof DomainError ? e.code : isWarning ? 'import_timeout' : undefined;
  return {
    set_number: row.sn,
    success: false,
    error: msg,
    isWarning,
    ...(code ? { code, ...(e instanceof DomainError && e.vars ? { vars: e.vars } : {}) } : {}),
  };
}

async function runCsvImportFrom(sk: SetsContext, n: CsvPayload, k: JobContext): Promise<void> {
  const userId = Number(n.user_id),
    run = String(n.run),
    rows = n.rows ?? [];
  const state = await sk.jobTracking.setImportProgress(userId, run);
  if (!state) return;
  const results = state.results;
  const write = () =>
    sk.jobTracking.jobUpdate(userId, { done: results.length, results: JSON.stringify(results), current: null }, run);

  if (state.current && results.length < rows.length) {
    results.push({
      set_number: rows[results.length]!.sn,
      success: false,
      isWarning: true,
      code: 'import_row_interrupted',
      error: errorText('import_row_interrupted', 'de'),
    });
    if (!(await write())) return;
  }
  for (let i = results.length; i < rows.length; i++) {
    if (k.ended) throw new JobInterrupted();
    const row = rows[i]!;
    // Aborted, superseded or assigned elsewhere: stop without writing into foreign rows.
    if (!(await k.heartbeat()) || !(await sk.jobTracking.jobUpdate(userId, { current: row.sn }, run))) return;
    await sk.jobTracking.reportJobStatus(userId);
    results.push(await importRow(sk, row, userId, run));
    if (!(await write())) return;
    await sk.jobTracking.reportJobStatus(userId);
  }
  await sk.jobTracking.jobUpdate(userId, { status: 'done', current: null }, run);
  await sk.jobTracking.reportJobStatus(userId);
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

export { runCsvImportFrom, csvImportGivenUp };
