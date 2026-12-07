/** Load the Rebrickable CSVs daily: the local catalog saves one API call
 * per display and the daily quota. */
import { blColorNumberFrom } from '../catalog';
import { type Payload, type JobRun as CsvRun, type TextPart, textPart } from '../jobQueue';
import { reloadBlNumbers } from './partsImport';
import { errorMessage, logAndContinue, withoutMissingFile } from '../infra/error';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../infra/appPaths';
import { fork as _fork } from 'node:child_process';
import { attempts } from '../infra/result';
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

/** A step as the German sentence (released app, tile label) and as codes for the clients. */
interface Step {
  text: string;
  parts: TextPart[];
}

function reporter(kx: CatalogSyncContext, csvRun: CsvRun) {
  return ({ text: step, parts }: Step, progress: number, sub: string | null = null, subPart?: TextPart) => {
    void kx.jobQueue
      .reportStartState({ ready: false, step, parts, progress, total: TOTAL_STEPS, sub })
      .catch(logAndContinue('rb-csv:start'));
    void csvRun
      .progress?.({
        done: progress,
        total: TOTAL_STEPS,
        text: sub,
        step: `CSV-Import: ${step}`,
        ...(subPart ? { parts: [subPart] } : {}),
      })
      .catch(logAndContinue('rb-csv:progress'));
    if (!sub && !step.includes('k)')) report(step);
  };
}

async function runWorker(
  k: CatalogSyncContext,
  csvRun: CsvRun,
  process: ImportProcess,
  task: string,
  stepNum: number,
  stepLabel: string,
  filename: string,
) {
  const report = reporter(k, csvRun);
  const downloading = fileStep(task, stepLabel, 'Download…', textPart('csv_downloading'));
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
    report(fileStep(task, stepLabel, 'importing…', textPart('csv_importing')), fileOverall(stepNum, 'import', 0));
    return await importInWorker(k, csvRun, process, task, stepNum, stepLabel);
  } finally {
    // Clean up — also on abort: inventory_parts.csv.tmp is about one gigabyte.
    await fs.promises.unlink(tmpFile).catch(withoutMissingFile('rb-csv:unlink'));
  }
}

/** The file's sentence with the phase in brackets; for the clients its code and the phase's. */
function fileStep(task: string, label: string, phase: string, phasePart: TextPart): Step {
  return { text: `${label} (${phase})`, parts: [textPart(`csv_${task}`), phasePart] };
}

function reportImport(
  report: ReturnType<typeof reporter>,
  task: string,
  stepLabel: string,
  stepNum: number,
  msg: { pct?: number | null; total?: number },
) {
  const k = ((msg.total ?? 0) / 1000).toFixed(0);
  const step: Step =
    (msg.total ?? 0) > 0
      ? fileStep(task, stepLabel, `${k}k`, textPart('csv_rows', { k }))
      : { text: stepLabel, parts: [textPart(`csv_${task}`)] };
  const pct = msg.pct ?? null;
  report(
    step,
    fileOverall(stepNum, 'import', pct ?? 0),
    pct === null ? null : `${pct}%`,
    pct === null ? undefined : textPart('percent', { pct }),
  );
}

function importInWorker(
  kx: CatalogSyncContext,
  csvRun: CsvRun,
  _workerPath: ImportProcess,
  task: string,
  stepNum: number,
  stepLabel: string,
) {
  const report = reporter(kx, csvRun);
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
      if (msg.type === 'progress') reportImport(report, task, stepLabel, stepNum, msg);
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
  if ((await k.jobQueue.readState(CATALOG_EXTRAS_KEY)) === today) return;
  try {
    await runWorker(k, csvRun, process, 'themes', TOTAL_STEPS, 'Themen laden…', 'themes.csv.gz');
    await runWorker(
      k,
      csvRun,
      process,
      'inventory_minifigs',
      TOTAL_STEPS,
      'Inventar-Figuren laden…',
      'inventory_minifigs.csv.gz',
    );
    await k.jobQueue.setState(CATALOG_EXTRAS_KEY, today);
    report('catalog extras (themes + inventory_minifigs): daily import done');
  } catch (e) {
    if (csvRun.signal?.aborted) throw e;
    report(`catalog extras: daily import failed: ${errorMessage(e)}`);
  }
}

// Daily even without a main sync, in case the file was added later.
async function syncPartCategoriesDaily(k: CatalogSyncContext, csvRun: CsvRun, process: ImportProcess, today: string) {
  if ((await k.jobQueue.readState(PART_CAT_KEY)) === today) return;
  try {
    await runWorker(k, csvRun, process, 'part_categories', TOTAL_STEPS, 'Kategorien laden…', 'part_categories.csv.gz');
    await k.jobQueue.setState(PART_CAT_KEY, today);
    report('part_categories: daily import done');
  } catch (e) {
    if (csvRun.signal?.aborted) throw e;
    report(`part_categories: daily import failed: ${errorMessage(e)}`);
  }
}

const FILES: [string, string, string][] = [
  ['colors', 'Farben laden…', 'colors.csv.gz'],
  ['part_categories', 'Kategorien laden…', 'part_categories.csv.gz'],
  ['parts', 'Teile laden…', 'parts.csv.gz'],
  ['sets', 'Sets laden…', 'sets.csv.gz'],
  ['themes', 'Themen laden…', 'themes.csv.gz'],
  ['inventories', 'Inventare laden…', 'inventories.csv.gz'],
  ['inventory_parts', 'Inventar-Teile laden…', 'inventory_parts.csv.gz'],
  ['inventory_minifigs', 'Inventar-Figuren laden…', 'inventory_minifigs.csv.gz'],
];

async function loadEverything(
  kx: CatalogSyncContext,
  csvRun: CsvRun,
  process: ImportProcess,
  today: string,
): Promise<void> {
  report(`Starting CSV sync for ${today}...`);
  try {
    for (const [i, [task, label, file]] of FILES.entries())
      await runWorker(kx, csvRun, process, task, i + 1, label, file);
    // Written first, then "done today": otherwise a run whose marker is missing would count as finished.
    for (const k of [SYNC_KEY, PART_CAT_KEY, CATALOG_EXTRAS_KEY]) await kx.jobQueue.setState(k, today);
    report(`CSV sync complete for ${today}`);
  } catch (e) {
    report(`CSV sync failed: ${errorMessage(e)}`);
    // Without a catalog the app is usable; without this message the
    // start screen would stay. The job schedules the next attempt with backoff.
    await kx.jobQueue.reportStartState({
      ready: true,
      step: 'Katalog nicht geladen',
      parts: [textPart('catalog_not_loaded')],
      progress: TOTAL_STEPS,
      total: TOTAL_STEPS,
    });
    throw e;
  }
}

async function loadBlColors(k: CatalogSyncContext): Promise<void> {
  const key = await k.externalSources.sources.getRbKey();
  if (!key) return;
  report('[colors] Fetching BrickLink color mapping from Rebrickable API…');
  let page = 1,
    count = 0,
    hasNext = true;
  while (hasNext) {
    // Without an answer the previous mapping stays; the next reconciliation tries again.
    const fetch = await attempts(
      'csv-sync:fetch',
      k.externalSources.sources.httpsGetRobust(
        `https://rebrickable.com/api/v3/lego/colors/?page_size=200&page=${page}`,
        { Authorization: `key ${key}` },
        30000,
      ),
    );
    if (!fetch.ok || fetch.value.status !== 200) break;
    const { body } = fetch.value;
    const data = JSON.parse(body) as { results?: Record<string, unknown>[]; next?: string | null };
    for (const c of data.results || []) {
      const blId = blColorNumberFrom(c);
      if (blId != null) {
        await k.catalog.rememberBlColorNumber(Number(c.id), blId);
        count++;
      }
    }
    hasNext = !!data.next;
    page++;
  }
  report(`[colors] BrickLink color mapping: ${count} colors cached`);
}

async function run(k: CatalogSyncContext, csvRun: CsvRun = {}, process: ImportProcess = null) {
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  const today = k.clock.date().toISOString().slice(0, 10);
  if ((await k.jobQueue.readState(SYNC_KEY)) === today) {
    report(`Already synced today (${today}) — skipping CSV download`);
    await syncPartCategoriesDaily(k, csvRun, process, today);
    await syncCatalogExtrasDaily(k, csvRun, process, today);
    await k.jobQueue.reportStartState({
      ready: true,
      step: 'Bereit (Cache)',
      parts: [textPart('ready_cached')],
      progress: TOTAL_STEPS,
      total: TOTAL_STEPS,
    });
  } else {
    await loadEverything(k, csvRun, process, today);
  }
  await reloadBlNumbers(k, csvRun).catch(logAndContinue('rb-csv:bl-numbers'));
  await k.jobQueue.reportStartState({
    ready: true,
    step: 'Bereit',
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
  if (!n.onStart) await k.jobQueue.deleteState(SYNC_KEY);
  await run(k, csvRun, process);
}

export { run, csvReconcile };
