/** Load the Rebrickable CSVs daily: the local catalog saves one API call
 * per display and the daily quota. */
import { type Payload, type JobRun as CsvRun, type TextPart, textPart } from '../jobQueue';
import { reloadBlNumbers } from './partsImport';
import { errorMessage, logAndContinue, withoutMissingFile } from '../infra/error';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../infra/appPaths';
import { fork as _fork } from 'node:child_process';
import type { CatalogSyncContext } from './context';
import { log } from '../infra/log';

const SYNC_KEY = 'rb_csv_last_sync';
const PART_CAT_KEY = 'rb_part_categories_last_sync';
const CATALOG_EXTRAS_KEY = 'rb_catalog_extras_last_sync';

function report(msg: string) {
  log.info(`[rb-csv-sync] ${msg}`);
}

/** The import runs in a process of its own; its entry point is execution and lives in jobs/,
 * the handler table passes its path in (jobs/startJobs.ts). */
type ImportProcess = string | null;

// Every file occupies a section of TOTAL_STEPS so that the bar
// grows continuously instead of jumping per file.
const TOTAL_STEPS = 8;
const DOWNLOAD_WEIGHT = 0.4;
function fileOverall(stepNum: number, phase: 'download' | 'import', pct: number) {
  const p = Math.max(0, Math.min(100, pct || 0)) / 100;
  const frac = phase === 'download' ? DOWNLOAD_WEIGHT * p : DOWNLOAD_WEIGHT + (1 - DOWNLOAD_WEIGHT) * p;
  return stepNum - 1 + frac;
}

/** A step as codes: the start screen, the monitor and the job list word it in the reader's language. */
type Step = TextPart[];

function reporter(k: CatalogSyncContext, csvRun: CsvRun) {
  return (step: Step, progress: number, sub: string | null = null, subPart?: TextPart) => {
    void k.jobState
      .reportStartState({ ready: false, parts: step, progress, total: TOTAL_STEPS, sub })
      .catch(logAndContinue('rb-csv:start'));
    void csvRun
      .progress?.({ done: progress, total: TOTAL_STEPS, parts: subPart ? [...step, subPart] : step })
      .catch(logAndContinue('rb-csv:progress'));
    if (!sub && !step.some(p => p.code === 'csv_rows')) report(step.map(p => p.code).join(' '));
  };
}

async function runWorker(
  k: CatalogSyncContext,
  csvRun: CsvRun,
  process: ImportProcess,
  task: string,
  stepNum: number,
  filename: string,
) {
  const report = reporter(k, csvRun);
  const downloading = fileStep(task, textPart('csv_downloading'));
  report(downloading, fileOverall(stepNum, 'download', 0));
  const tmpFile = path.join(DATA_DIR, filename.replace('.gz', '.tmp'));
  let last = 0;
  try {
    await k.externalSources.sources.loadCatalogCsv(filename, tmpFile, {
      ...(csvRun.signal ? { signal: csvRun.signal } : {}),
      atProgress: (bytes, total) => {
        if (k.clock.now() - last < 700) return;
        last = k.clock.now();
        const pct = total > 0 ? Math.round((bytes / total) * 100) : 0;
        report(
          downloading,
          fileOverall(stepNum, 'download', pct),
          total > 0 ? `${pct}%` : `${(bytes / 1048576).toFixed(1)} MB`,
          total > 0 ? textPart('percent', { pct }) : textPart('megabytes', { mb: (bytes / 1048576).toFixed(1) }),
        );
      },
    });
    report(fileStep(task, textPart('csv_importing')), fileOverall(stepNum, 'import', 0));
    return await importInWorker(k, csvRun, process, task, stepNum);
  } finally {
    // Clean up — also on abort: inventory_parts.csv.tmp is about one gigabyte.
    await fs.promises.unlink(tmpFile).catch(withoutMissingFile('rb-csv:unlink'));
  }
}

/** The file's code followed by its phase's. */
function fileStep(task: string, phasePart: TextPart): Step {
  return [textPart(`csv_${task}`), phasePart];
}

function reportImport(
  report: ReturnType<typeof reporter>,
  task: string,
  stepNum: number,
  msg: { pct?: number | null; total?: number },
) {
  const k = ((msg.total ?? 0) / 1000).toFixed(0);
  const step: Step = (msg.total ?? 0) > 0 ? fileStep(task, textPart('csv_rows', { k })) : [textPart(`csv_${task}`)];
  const pct = msg.pct ?? null;
  report(
    step,
    fileOverall(stepNum, 'import', pct ?? 0),
    pct === null ? null : `${pct}%`,
    pct === null ? undefined : textPart('percent', { pct }),
  );
}

function importInWorker(
  k: CatalogSyncContext,
  csvRun: CsvRun,
  _workerPath: ImportProcess,
  task: string,
  stepNum: number,
) {
  const report = reporter(k, csvRun);
  return new Promise((resolve, reject) => {
    if (!_workerPath) {
      reject(new Error('no import process set (jobs/startJobs.ts)'));
      return;
    }
    const worker = _fork(_workerPath, [], { silent: false });
    const cancellation = () => {
      worker.kill();
      reject(csvRun.signal?.reason ?? new Error('cancelled'));
    };
    csvRun.signal?.addEventListener('abort', cancellation, { once: true });
    worker.on('message', (msg: { type?: string; pct?: number | null; total?: number; error?: string }) => {
      if (msg.type === 'progress') reportImport(report, task, stepNum, msg);
      else if (msg.type === 'error') reject(new Error(msg.error));
      else if (msg.type === 'complete') resolve(undefined);
    });
    worker.on('error', reject);
    worker.on('exit', (code: number | null) => {
      csvRun.signal?.removeEventListener('abort', cancellation);
      if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
    });
    worker.send({ task });
  });
}

// Catch up if the main sync already ran today but these files are missing.
async function syncCatalogExtrasDaily(k: CatalogSyncContext, csvRun: CsvRun, process: ImportProcess, today: string) {
  if ((await k.jobState.readState(CATALOG_EXTRAS_KEY)) === today) return;
  try {
    await runWorker(k, csvRun, process, 'themes', TOTAL_STEPS, 'themes.csv.gz');
    await runWorker(k, csvRun, process, 'inventory_minifigs', TOTAL_STEPS, 'inventory_minifigs.csv.gz');
    await k.jobState.setState(CATALOG_EXTRAS_KEY, today);
    report('catalog extras (themes + inventory_minifigs): daily import done');
  } catch (e) {
    if (csvRun.signal?.aborted) throw e;
    report(`catalog extras: daily import failed: ${errorMessage(e)}`);
  }
}

// Daily even without a main sync, in case the file was added later.
async function syncPartCategoriesDaily(k: CatalogSyncContext, csvRun: CsvRun, process: ImportProcess, today: string) {
  if ((await k.jobState.readState(PART_CAT_KEY)) === today) return;
  try {
    await runWorker(k, csvRun, process, 'part_categories', TOTAL_STEPS, 'part_categories.csv.gz');
    await k.jobState.setState(PART_CAT_KEY, today);
    report('part_categories: daily import done');
  } catch (e) {
    if (csvRun.signal?.aborted) throw e;
    report(`part_categories: daily import failed: ${errorMessage(e)}`);
  }
}

// The task names the file and, as `csv_<task>`, the step's code.
const FILES = [
  'colors',
  'part_categories',
  'parts',
  'sets',
  'themes',
  'inventories',
  'inventory_parts',
  'inventory_minifigs',
] as const;

async function loadEverything(
  k: CatalogSyncContext,
  csvRun: CsvRun,
  process: ImportProcess,
  today: string,
): Promise<void> {
  report(`Starting CSV sync for ${today}...`);
  try {
    for (const [i, task] of FILES.entries()) await runWorker(k, csvRun, process, task, i + 1, `${task}.csv.gz`);
    // Written first, then "done today": otherwise a run whose marker is missing would count as finished.
    for (const key of [SYNC_KEY, PART_CAT_KEY, CATALOG_EXTRAS_KEY]) await k.jobState.setState(key, today);
    report(`CSV sync complete for ${today}`);
  } catch (e) {
    report(`CSV sync failed: ${errorMessage(e)}`);
    // Without a catalog the app is usable; without this message the
    // start screen would stay. The job schedules the next attempt with backoff.
    await k.jobState.reportStartState({
      ready: true,
      parts: [textPart('catalog_not_loaded')],
      progress: TOTAL_STEPS,
      total: TOTAL_STEPS,
    });
    throw e;
  }
}

/** The only writer of the BrickLink color numbers; readers take them from the catalog. Without an
 * answer the previous mapping stays, the next reconciliation tries again. */
async function loadBlColors(k: CatalogSyncContext): Promise<void> {
  report('[colors] Fetching BrickLink color mapping from Rebrickable API…');
  const pairs: { colorId: number; blColorId: number }[] = [];
  for await (const c of k.externalSources.sources.colors())
    if (c.blColorId !== null) pairs.push({ colorId: c.id, blColorId: c.blColorId });
  await k.bricklink.rememberBlColorNumbers(pairs);
  report(`[colors] BrickLink color mapping: ${pairs.length} colors cached`);
}

/** @internal only tests read it */
export async function run(k: CatalogSyncContext, csvRun: CsvRun = {}, process: ImportProcess = null) {
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  const today = k.clock.date().toISOString().slice(0, 10);
  if ((await k.jobState.readState(SYNC_KEY)) === today) {
    report(`Already synced today (${today}) — skipping CSV download`);
    await syncPartCategoriesDaily(k, csvRun, process, today);
    await syncCatalogExtrasDaily(k, csvRun, process, today);
    await k.jobState.reportStartState({
      ready: true,
      parts: [textPart('ready_cached')],
      progress: TOTAL_STEPS,
      total: TOTAL_STEPS,
    });
  } else {
    await loadEverything(k, csvRun, process, today);
  }
  await reloadBlNumbers(k, csvRun).catch(logAndContinue('rb-csv:bl-numbers'));
  await k.jobState.reportStartState({
    ready: true,
    parts: [textPart('ready')],
    progress: TOTAL_STEPS,
    total: TOTAL_STEPS,
  });
  report('Startup complete — server ready');
  await loadBlColors(k).catch(logAndContinue('rb-csv:bl-colors'));
}

/** At startup only if not loaded today yet; the daily run and the manually triggered one always load. */
async function csvReconcile(
  k: CatalogSyncContext,
  n: Payload<'csv_sync'>,
  csvRun: CsvRun,
  process: ImportProcess = null,
): Promise<void> {
  if (!n.onStart) await k.jobState.deleteState(SYNC_KEY);
  await run(k, csvRun, process);
}

export { csvReconcile };
