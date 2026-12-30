/** The tiles of the monitoring page: state per background job and schedule. */
import fs from 'node:fs';
import path from 'node:path';
import { DAILY_JOBS } from './timesOfDay';
import { imgDlPending, imgDlReset, tile, tiles } from './tiles';
import { PDF_JOB_DIR } from '../infra/appPaths';
import { reportError } from '../infra/error';
import { Degradations } from '../infra/result';
import { type TextPart, textPart as part } from '../jobQueue';
import type { ManagementContext } from './context';

// One deadline for both tiles; three minutes at a tick of twenty seconds.
const JOB_FRESH_MS = 3 * 60_000;

type Tile = Record<string, unknown>;

// The subtitle goes out as codes (`sub_parts`): the tile is built without a request, so the client
// translates. The German `sub` is only for the released app (android-v2026.11.30).
// compat: contract-outdated-fields
type Tiles = Record<string, Tile>;

const count = (degradations: Degradations, p: Promise<number>, location: string) => degradations.orElse(location, p, 0);

/** A JSON state from run_state; a damaged one counts as none. */
async function readRunState<T>(k: ManagementContext, degradations: Degradations, key: string): Promise<T | null> {
  const raw = await degradations.orElse(key, k.jobState.readState(key), null);
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (e) {
    // The monitor still shows the other tiles; the log says which state is broken.
    reportError(`monitor:run-state ${key}`, e);
    return null;
  }
}

function blIdsTile(previous: Tile, mapped: number, total: number): Tile | null {
  if (total <= 0) return null;
  return {
    ...previous,
    status: mapped < total ? (previous.status === 'running' ? 'running' : 'idle') : 'done',
    progress: mapped,
    total: total,
    sub: mapped < total ? `${mapped} / ${total} gemappt` : `Alle ${total} gemappt`,
    sub_parts: [mapped < total ? part('part_mapped', { n: mapped, total }) : part('all_mapped', { n: total })],
  };
}

/** Done means every number was asked for: Brick Owl does not know all of them, so found and total stay apart. */
function boIdsTile(previous: Tile, n: { total: number; found: number; open: number }): Tile | null {
  if (n.total <= 0) return null;
  const counts = { progress: n.total - n.open, total: n.total };
  if (previous.status === 'error') return { ...previous, ...counts };
  return {
    ...previous,
    ...counts,
    status: previous.status === 'running' ? 'running' : n.open > 0 ? 'idle' : 'done',
    sub: `${n.found} / ${n.total} gemappt`,
    sub_parts: [
      part('part_mapped', { n: n.found, total: n.total }),
      ...(n.open > 0 ? [part('pending', { n: n.open })] : []),
    ],
  };
}

/** Counted once: open, done and failed from the same query. */
async function instructionJobs(k: ManagementContext, degradations: Degradations) {
  const row = await degradations.orElse('instructions', k.jobQueue.countKind('instructions'), null);
  return { open: row ? row.pending + row.running : 0, done: row?.done ?? 0, error: row?.error ?? 0 };
}

function instructionsTile(previous: Tile, a: { open: number; done: number; error: number }): Tile | null {
  const total = a.open + a.done + a.error;
  if (total <= 0) return null;
  return {
    ...previous,
    status: a.open > 0 ? 'running' : 'done',
    progress: a.done,
    total: total,
    sub: a.open > 0 ? `${a.open} ausstehend` : 'Alle erledigt',
    sub_parts: [a.open > 0 ? part('pending', { n: a.open }) : part('all_done')],
  };
}

async function bricksetTile(k: ManagementContext, degradations: Degradations): Promise<Tile> {
  const { waiting, due } = await degradations.orElse('brickset', k.externalSources.brickset.numbers(), {
    waiting: 0,
    due: 0,
  });
  return {
    label: 'Brickset Retry Queue',
    status: waiting === 0 ? 'done' : 'idle',
    progress: 0,
    total: waiting,
    last_run: null,
    sub:
      waiting === 0
        ? // German on purpose: deprecated `sub`, shown by the app of 30.11.; the UI reads sub_parts
          'Keine ausstehenden Einträge'
        : due > 0
          ? `${due} Sets bereit zum Retry, ${waiting - due} warten`
          : `${waiting} Sets warten auf morgen`,
    sub_parts: [
      waiting === 0
        ? part('none_pending')
        : due > 0
          ? part('retry_ready', { n: due, w: waiting - due })
          : part('wait_tomorrow', { n: waiting }),
    ],
  };
}

/** "running" means: has done something RECENTLY (timestamp of the state). */
const isFresh = (k: ManagementContext, time: unknown) =>
  typeof time === 'number' && k.clock.now() - time < JOB_FRESH_MS;

/** Capped to the really open images: that heals an orphaned counter after a crash. */
async function imagesInProgress(k: ManagementContext, degradations: Degradations, open: number): Promise<number> {
  const active = await degradations.orElse('images', imgDlPending(k), 0);
  if (open === 0 && active > 0) {
    await imgDlReset(k);
    return 0;
  }
  return Math.min(active, open);
}

async function redownloadState(k: ManagementContext, degradations: Degradations) {
  const reDl = await readRunState<{ running?: boolean; at?: number; phase?: string; done?: number; total?: number }>(
    k,
    degradations,
    'imgredl_status',
  );
  const running = reDl?.running === true && (typeof reDl.at !== 'number' || isFresh(k, reDl.at));
  const sub = !running
    ? null
    : reDl?.phase === 'scanning'
      ? '↻ suche fehlende Bilder…'
      : `↻ ${reDl?.done || 0}/${reDl?.total || 0} fehlende neu geladen`;
  return { reDl, running, sub };
}

/** What the image tile counts; `sinceRun` null: the catalog job has not run yet. */
type ImageCounts = {
  open: number;
  finished: number;
  openCatalog: number;
  active: number;
  jobRunning: boolean;
  sinceRun: number | null;
};

function imageTileSub(c: ImageCounts): string {
  const waited =
    c.sinceRun === null
      ? ' · Job noch nicht gelaufen'
      : ` · seit ${Math.round(c.sinceRun / 60_000)} min kein Durchgang`;
  const catalogSub =
    c.openCatalog > 0 ? `${c.openCatalog} Katalog-Bilder in Warteschlange` + (c.jobRunning ? '' : waited) : null;
  const inventorySub =
    c.active > 0
      ? `${c.active} Bilder werden geladen`
      : c.open > 0
        ? `${c.open} Bilder noch nicht gecacht`
        : `Alle ${c.finished} Bilder gecacht`;
  return catalogSub ? `Bestand: ${inventorySub} · ${catalogSub}` : inventorySub;
}

function imageTileParts(c: ImageCounts): TextPart[] {
  const holding =
    c.active > 0
      ? part('images_loading', { n: c.active })
      : c.open > 0
        ? part('images_open', { n: c.open })
        : part('imgs_cached', { n: c.finished });
  const parts: TextPart[] = [{ ...holding, ...(c.openCatalog > 0 ? { ago: 'holding' as const } : {}) }];
  if (c.openCatalog > 0) {
    parts.push(part('catalog_queue', { n: c.openCatalog }));
    if (!c.jobRunning)
      parts.push(c.sinceRun === null ? part('never_ran') : part('no_run', { min: Math.round(c.sinceRun / 60_000) }));
  }
  return parts;
}

async function imageTile(k: ManagementContext, degradations: Degradations): Promise<Tile> {
  const [openParts, finished, setMinifigs, inventoryMinifigs, openCatalog] = await Promise.all([
    count(degradations, k.management.partImagesOpen(), 'images'),
    count(degradations, k.management.partImagesDone(), 'images'),
    count(degradations, k.management.setMinifigImagesOpen(), 'images'),
    // Figures of the inventory are stored locally by the same run; they belong to the open set.
    count(degradations, k.management.holdingMinifigImagesOpen(), 'images'),
    count(degradations, k.management.catalogImagesOpen(), 'images'),
  ]);
  const open = openParts + setMinifigs + inventoryMinifigs;
  const job = await degradations.orElse('images', tile(k, 'imgDl'), null);
  const active = await imagesInProgress(k, degradations, open);
  const { reDl, running: reDlRunning, sub: reDlSub } = await redownloadState(k, degradations);
  // "running" means: has recently done something, according to the database.
  const lastRun = await readRunState<{ zeit?: number }>(k, degradations, 'imgqueue_last_run');
  const sinceRun = lastRun?.zeit ? k.clock.now() - lastRun.zeit : null;
  const jobRunning = isFresh(k, lastRun?.zeit);
  const counts = { open, finished, openCatalog, active, jobRunning, sinceRun };
  const basisSub = imageTileSub(counts);
  const parts = imageTileParts(counts);
  if (reDlRunning)
    parts.push(
      reDl?.phase === 'scanning'
        ? part('new_search')
        : part('reloaded', { n: reDl?.done || 0, total: reDl?.total || 0 }),
    );
  const running = active > 0 || reDlRunning || (openCatalog > 0 && jobRunning);
  return {
    label: '📥 Bild-Download (CDN)',
    status: running ? 'running' : open > 0 || openCatalog > 0 ? 'idle' : 'done',
    sub: reDlSub ? `${basisSub} · ${reDlSub}` : basisSub,
    sub_parts: parts,
    // With the queue, otherwise the bar would stand at 100 % while images are pending.
    progress: finished,
    total: finished + open + openCatalog,
    queue: openCatalog,
    queue_last_run: lastRun?.zeit || null,
    last_run: job?.last_run || null,
    can_redownload: true,
  };
}

/** One status per job file; an unreadable one is reported and counts as neither. */
async function pdfJobStatus(file: string): Promise<string | undefined> {
  try {
    return (JSON.parse(await fs.promises.readFile(path.join(PDF_JOB_DIR, file), 'utf8')) as { status?: string }).status;
  } catch (e) {
    reportError('admin:read-pdf-job', e);
    return undefined;
  }
}

async function pdfTile(): Promise<Tile> {
  let inProgress = 0,
    finished = 0;
  try {
    const files = (await fs.promises.readdir(PDF_JOB_DIR)).filter((f: string) => f.endsWith('.json'));
    for (const status of await Promise.all(files.map(pdfJobStatus))) {
      if (status === 'running') inProgress++;
      else if (status === 'done') finished++;
    }
  } catch (e) {
    reportError('admin:read-job-folder', e);
  }
  return {
    label: '📄 PDF-Jobs',
    status: inProgress > 0 ? 'running' : finished > 0 ? 'idle' : 'done',
    progress: 0,
    total: 0,
    last_run: null,
    sub:
      inProgress > 0
        ? `${inProgress} PDF(s) werden erstellt`
        : finished > 0
          ? `${finished} PDF(s) bereit zum Download`
          : 'Keine aktiven Jobs',
    sub_parts: [
      inProgress > 0
        ? part('pdf_running', { n: inProgress })
        : finished > 0
          ? part('pdf_ready', { n: finished })
          : part('no_active'),
    ],
  };
}

async function schedules(
  k: ManagementContext,
): Promise<Record<string, { type: string; time?: string; minutes?: number }>> {
  // One read for all tiles: a query per job would grow with every new daily job.
  const values = await k.settings.globalValuesWithoutSecrets();
  const from: Record<string, { type: string; time?: string; minutes?: number }> = {};
  for (const dj of DAILY_JOBS)
    from[dj.monitorKey] = { type: 'daily', time: values[`job_time_${dj.name}`] || dj.default };
  from.priceJob = { type: 'interval', minutes: await k.settings.globalSetting('price_job_interval_minutes') };
  return from;
}

/** Extended by numbers only the database knows; one function per tile. */
export async function jobMonitor(k: ManagementContext) {
  const jobs: Tiles = await tiles(k); // from run_state: the job process writes, reading happens here
  const degradations = new Degradations();
  const [instructions, mapped, blTotal, boNumbers, rbParts, rbInventory, lastSync] = await Promise.all([
    instructionJobs(k, degradations),
    count(degradations, k.management.mappedParts(), 'bl_mapping'),
    count(degradations, k.management.bricklinkParts(), 'bl_mapping'),
    degradations.orElse('bl_mapping', k.management.brickowlNumbers(), { total: 0, found: 0, open: 0 }),
    count(degradations, k.management.rbParts(), 'catalog'),
    count(degradations, k.management.rbInventoryParts(), 'catalog'),
    k.jobState.readState('rb_csv_last_sync'),
  ]);
  const blIds = blIdsTile(jobs.blIds ?? {}, mapped, blTotal);
  if (blIds) jobs.blIds = blIds;
  const boIds = boIdsTile(jobs.boIds ?? {}, boNumbers);
  if (boIds) jobs.boIds = boIds;
  const instruction = instructionsTile(jobs.instrQueue ?? {}, instructions);
  if (instruction) jobs.instrQueue = instruction;
  [jobs.bricksetRetry, jobs.imgDl] = await Promise.all([bricksetTile(k, degradations), imageTile(k, degradations)]);
  jobs.pdfJobs = await pdfTile();
  return {
    jobs,
    schedules: await schedules(k),
    db: {
      instr_queue: { pending: instructions.open, done: instructions.done, failed: instructions.error },
      bl_mapping: { mapped: mapped, total: blTotal },
      csv_cache: { parts: rbParts, inventory_parts: rbInventory, last_sync: lastSync || null },
    },
    ...degradations.detail(),
  };
}
