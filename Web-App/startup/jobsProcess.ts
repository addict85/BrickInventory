import fs from 'node:fs';
import { logAndContinue, reportError } from '../src/infra/error';
import { config } from '../src/infra/config';
import { startJobWorker } from '../jobs/startJobs';
import { FOLLOWUP_RUNS, type FollowUpStep } from '../src/management';
import { textPart } from '../src/jobQueue';
import type { Services } from './wiring';
import { log } from '../src/infra/log';

/** The `jobs` healthcheck reads this file's age; an operator's own compose file may check the old name. */
// compat: jobs-heartbeat-old-file
const HEARTBEAT_FILES = ['/tmp/brickinventory-jobs.alive', '/tmp/brickinventory-jobs.lebt'];
/** The admin sees from the same stamp in run_state whether a job process is running; stored, hence German.
 * @internal only tests read it */
export const HEARTBEAT_KEY = 'jobs_lebenszeichen';
const HEARTBEAT_MS = 30_000;
const PLAN_CHECK_MS = 5 * 60_000;
/** If the worker does not complete a round for this long, the sign of life stays out. */
const STILL_AT_MOST_MS = 2 * HEARTBEAT_MS;

export interface JobsRun {
  /** `lastRound()` is a performance.now() stamp: only its distance counts. */
  worker: { lastRound(): number; stop(): Promise<void> } | null;
  heartbeat: NodeJS.Timeout | null;
  planCheck: NodeJS.Timeout | null;
}

/** Only a worker that completes rounds counts as alive; an interval alone would report a failed start.
 * @internal only tests read it */
export function renewHeartbeat(d: Services, worker: JobsRun['worker']): Promise<void> {
  if (!worker || performance.now() - worker.lastRound() > STILL_AT_MOST_MS) return Promise.resolve();
  for (const file of HEARTBEAT_FILES)
    fs.writeFile(file, String(d.clock.now()), { mode: 0o600 }, e => {
      if (e) reportError('jobs:heartbeat', e);
    });
  return d.jobState.setState(HEARTBEAT_KEY, d.clock.date().toISOString()).catch(logAndContinue('jobs:heartbeat'));
}

/** A second job process is harmless: each claims jobs with SKIP LOCKED. */
export async function startJobs(d: Services): Promise<JobsRun> {
  const takenOver = await d.jobState.registerProcess();
  if (takenOver) log.info(`[jobs] ${takenOver} jobs of an ended process taken over`);
  await d.jobState.reportStartState({ ready: false, parts: [textPart('catalog_loading')], progress: 0, total: 6 });
  await d.jobState.planAll();
  await d.jobState.advanceSchedule('csv_sync', 0, { onStart: true });
  await d.jobState.advanceSchedule('cleanup', 0);
  await d.jobState.advanceSchedule('prices', 30);
  await d.jobState.advanceSchedule('image_followup', 30);
  await d.jobState.advanceSchedule('cleanup_daily', 60);
  await d.jobState.advanceSchedule('revocation_list', 0);
  for (const [step, { afterSeconds }] of Object.entries(FOLLOWUP_RUNS) as [FollowUpStep, { afterSeconds: number }][])
    await d.jobQueue.enqueue('followup', { schritt: step }, { key: `followup:${step}`, afterSeconds, maxAttempts: 3 });
  if (await d.images.openImageDemand()) await d.images.imageDemandKick();
  await d.finances.scheduleRateFetch();
  const worker = startJobWorker(d, { parallel: config().jobParallel, deadlineSec: config().jobDeadlineSec });
  void renewHeartbeat(d, worker);
  const heartbeat = setInterval(() => renewHeartbeat(d, worker), HEARTBEAT_MS);
  heartbeat.unref();
  const planCheck = setInterval(
    () => void d.jobState.planMissing().catch(logAndContinue('jobs:plan-check')),
    PLAN_CHECK_MS,
  );
  planCheck.unref();
  return { worker, heartbeat, planCheck };
}

/** On shutdown: finish running jobs or return them. */
export async function stopJobs(d: Services, run: JobsRun): Promise<void> {
  if (run.heartbeat) clearInterval(run.heartbeat);
  run.heartbeat = null;
  if (run.planCheck) clearInterval(run.planCheck);
  run.planCheck = null;
  const worker = run.worker;
  run.worker = null;
  await worker?.stop().catch(logAndContinue('shutdown:jobs'));
  d.jobState.deregisterProcess();
}
