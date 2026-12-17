import fs from 'node:fs';
import { logAndContinue, reportError } from '../src/infra/error';
import { config } from '../src/infra/config';
import { startJobWorker } from '../jobs/startJobs';
import { FOLLOWUP_RUNS, type FollowUpStep } from '../src/management';
import { textPart } from '../src/jobQueue';
import type { Services } from './wiring';
import { log } from '../src/infra/log';

/** The healthcheck of the `jobs` service (compose.yaml) looks at the age of this file. An operator's own
 * compose file still checks the old name, so both are written until the date in UPGRADE.md#ausweichnamen. */
// compat: jobs-heartbeat-old-file
const HEARTBEAT_FILES = ['/tmp/brickinventory-jobs.alive', '/tmp/brickinventory-jobs.lebt'];
/** The admin sees from the same stamp in run_state whether a job process is running; stored, hence German. */
export const HEARTBEAT_KEY = 'jobs_lebenszeichen';
const HEARTBEAT_MS = 30_000;
/** If the worker does not complete a round for this long, the sign of life stays out. */
const STILL_AT_MOST_MS = 2 * HEARTBEAT_MS;

/** What startJobs starts and stopJobs ends again; the entry point holds it. */
export interface JobsRun {
  /** `lastRound()` is a performance.now() stamp: only its distance counts. */
  worker: { lastRound(): number; stop(): Promise<void> } | null;
  heartbeat: NodeJS.Timeout | null;
}

/** Only a worker that completes its rounds counts as alive: an interval
 * alone would also report a process whose startup failed. The result
 * ends with writing to the database, so that a test can wait for it. */
export function renewHeartbeat(d: Services, worker: JobsRun['worker']): Promise<void> {
  if (!worker || performance.now() - worker.lastRound() > STILL_AT_MOST_MS) return Promise.resolve();
  for (const file of HEARTBEAT_FILES)
    fs.writeFile(file, String(d.clock.now()), { mode: 0o600 }, e => {
      if (e) reportError('jobs:heartbeat', e);
    });
  return d.jobQueue.setState(HEARTBEAT_KEY, d.clock.date().toISOString()).catch(logAndContinue('jobs:heartbeat'));
}

/** The background work (ROLE=jobs or both) only runs via jobs; a
 * second job process would be harmless, because each claims jobs with SKIP LOCKED. */
export async function startJobs(d: Services): Promise<JobsRun> {
  const takenOver = await d.jobQueue.registerProcess();
  if (takenOver) log.info(`[jobs] ${takenOver} jobs of an ended process taken over`);
  await d.jobQueue.reportStartState({ ready: false, parts: [textPart('catalog_loading')], progress: 0, total: 6 });
  await d.jobQueue.planAll();
  await d.jobQueue.advanceSchedule('csv_sync', 0, { onStart: true });
  await d.jobQueue.advanceSchedule('cleanup', 0);
  await d.jobQueue.advanceSchedule('prices', 30);
  await d.jobQueue.advanceSchedule('image_followup', 30);
  await d.jobQueue.advanceSchedule('cleanup_daily', 60);
  await d.jobQueue.advanceSchedule('revocation_list', 0);
  for (const [step, { afterSeconds }] of Object.entries(FOLLOWUP_RUNS) as [FollowUpStep, { afterSeconds: number }][])
    await d.jobQueue.enqueue('followup', { schritt: step }, { key: `followup:${step}`, afterSeconds, maxAttempts: 3 });
  if (await d.images.openImageDemand()) await d.images.imageDemandKick();
  await d.finances.scheduleRateFetch();
  const worker = startJobWorker(d, { parallel: config().jobParallel, deadlineSec: config().jobDeadlineSec });
  void renewHeartbeat(d, worker);
  const heartbeat = setInterval(() => renewHeartbeat(d, worker), HEARTBEAT_MS);
  heartbeat.unref();
  return { worker, heartbeat };
}

/** On shutdown: finish running jobs or return them. */
export async function stopJobs(d: Services, run: JobsRun): Promise<void> {
  if (run.heartbeat) clearInterval(run.heartbeat);
  run.heartbeat = null;
  const worker = run.worker;
  run.worker = null;
  await worker?.stop().catch(logAndContinue('shutdown:jobs'));
  d.jobQueue.deregisterProcess();
}
