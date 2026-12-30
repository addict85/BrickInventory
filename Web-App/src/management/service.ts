/** The monitoring page reaches foreign services and jobs only from here, without a layer jump in the routes. */
import fs from 'node:fs';
import { FetchError } from '../infra/fetch';
import { DAILY_JOBS } from './timesOfDay';
import path from 'node:path';
import { DATA_DIR, SET_IMAGES_DIR } from '../infra/appPaths';
import { errorMessage, reportError, withoutMissingFile } from '../infra/error';
import { Degradations, attempt } from '../infra/result';
import { requestsPerMinute } from '../images';
import { asFetchError } from '../externalSources';
import { failDomain, type ErrorCode } from '../infra/errorTexts';
import type { ManagementContext } from './context';
import { log } from '../infra/log';

const SOURCES: Record<string, (q: ManagementContext['externalSources']['sources']) => Promise<void>> = {
  rebrickable: q => q.checkRebrickableAccess(),
  brickset: q => q.checkBricksetAccess(),
  bricklink: q => q.checkBricklinkAccess(),
  brickowl: q => q.checkBrickowlAccess(),
};

const SOURCE_NAME: Record<string, string> = {
  rebrickable: 'Rebrickable',
  brickset: 'Brickset',
  bricklink: 'BrickLink',
  brickowl: 'Brick Owl',
};

/** The code tells the wizard what the admin has to do; the raw message travels along as `reason` for the
 * details, because the code alone hides what the remote service said. */
function sourceRejection(e: unknown): ErrorCode {
  const f = asFetchError(e),
    text = f.message;
  if (/nicht konfiguriert|nicht vollständig|not configured/i.test(text)) return 'source_without_key';
  if (
    f.isTransient ||
    (e instanceof FetchError && (e.reason === 'network' || e.reason === 'time_limit')) ||
    /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket hang up/i.test(text)
  )
    return 'source_unreachable';
  if (/\b(401|403)\b|invalid|ungültig|unauthori[sz]ed/i.test(text)) return 'source_rejected';
  return 'source_test_failed';
}

/** null if the access answers; otherwise code, name and raw reason. Only throws for an unknown source. */
export async function checkSource(
  k: ManagementContext,
  source: string,
): Promise<{ code: ErrorCode; source: string; reason: string } | null> {
  const check = Object.hasOwn(SOURCES, source) ? SOURCES[source] : undefined;
  if (!check) failDomain('invalid', 'source_unknown');
  try {
    await check(k.externalSources.sources);
    return null;
  } catch (e) {
    return { code: sourceRejection(e), source: SOURCE_NAME[source] ?? source, reason: errorMessage(e).slice(0, 200) };
  }
}

/** scripts/ops/backup.sh writes this file into the data folder after a complete backup; whoever monitors
 * the server reads from /admin/cache-stats how old the newest backup is, a missing one included. */
const BACKUP_MARKER = path.join(DATA_DIR, '.last-backup');

/** @returns ISO time of the last complete backup, null without a readable marker */
export async function lastBackupAt(file = BACKUP_MARKER): Promise<string | null> {
  const text = await fs.promises.readFile(file, 'utf8').catch(withoutMissingFile('management:backup-marker', ''));
  const at = new Date(text.trim());
  return text.trim() && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
}

export async function cacheStats(k: ManagementContext) {
  const noQuota = { count: 0, limit: 0, remaining: 0 };
  const degradations = new Degradations();
  const [stats, stale, rlBL, rlRB, rlBS, rlBO] = await Promise.all([
    degradations.orElse(
      'cache',
      Promise.all([k.bricklink.cacheState(), k.management.pricesInCache()]).then(([c, prices]) => ({ ...c, prices })),
      { prices: 0, subsets: 0, catalog: 0 },
    ),
    degradations.orElse('stale-prices', k.management.stalePrices(), 0),
    degradations.orElse('quota-bricklink', k.externalSources.quotaStatus('bricklink'), noQuota),
    degradations.orElse('quota-rebrickable', k.externalSources.quotaStatus('rebrickable'), noQuota),
    degradations.orElse('quota-brickset', k.externalSources.quotaStatus('brickset'), noQuota),
    degradations.orElse('quota-brickowl', k.externalSources.quotaStatus('brickowl'), noQuota),
  ]);
  return {
    ...stats,
    price_stale: stale,
    rate_limits: { bricklink: rlBL, rebrickable: rlRB, brickset: rlBS, brickowl: rlBO },
    db_pool: k.db.getPoolStats(),
    last_backup_at: await lastBackupAt(),
    ...degradations.detail(),
  };
}

export async function clearCaches(k: ManagementContext, all: boolean) {
  await k.finances.emptyPriceCache();
  if (all) {
    await k.bricklink.emptySubsetsCache();
    await k.bricklink.emptyCatalogCache();
  }
}

/** If there is quota left today, process right away instead of waiting until tomorrow. */
export async function bricksetLimitSet(k: ManagementContext, previous: number, fresh: number) {
  if (!(fresh > previous)) return;
  // The new limit is saved; without a counter state the queue waits for the next run.
  const rl = await attempt('management:quota-overview', k.externalSources.quotaStatus('brickset'));
  if (!rl.ok) return;
  const rest = Math.max(0, fresh - (rl.value.count || 0));
  if (rest <= 0) return;
  log.info(`[brickset] limit raised ${previous}→${fresh}, ${rest} fetches free — working through the queue`);
  await k.externalSources.brickset.now();
}

export async function requeueInstructions(k: ManagementContext) {
  const absent = await k.management.setsWithoutInstructions();
  for (const { set_number } of absent) {
    await k.instructions.deleteInstructions(set_number);
    await k.instructions.enqueueInstruction(set_number);
  }
  return absent.length;
}

/** `preis_job_stand` is stored with its own (camelCase) names; the answer renames them for the wire. */
export async function priceJobStatus(k: ManagementContext) {
  const plan = await k.management.lastRunOfType();
  let last: {
    lastRun?: string | null;
    lastDuration?: number | null;
    lastUpdated?: number;
    lastErrors?: number;
    log?: unknown;
  } = {};
  try {
    last = JSON.parse((await k.jobState.readState('preis_job_stand')) ?? '{}');
  } catch (e) {
    reportError('management:price-state', e);
  }
  const running = plan?.status === 'running';
  const job = {
    running: running,
    last_run: last.lastRun ?? null,
    last_duration: last.lastDuration ?? null,
    last_updated: last.lastUpdated ?? 0,
    last_errors: last.lastErrors ?? 0,
    next_run: plan && !running ? new Date(plan.due_at).toISOString() : null,
    progress:
      running && plan?.progress
        ? {
            current: plan.progress.done ?? 0,
            total: plan.progress.total ?? 0,
            set: plan.progress.text ?? null,
          }
        : null,
    log: Array.isArray(last.log) ? last.log.filter((line): line is string => typeof line === 'string') : [],
  };
  return { job, rate_limit: await k.externalSources.quotaStatus('bricklink') };
}

/** false if it is already running. */
export const runPriceJobNow = (k: ManagementContext) => k.jobState.advanceSchedule('prices');
/** Only queues the job; if that fails, the admin learns about it instead of the log. */
export async function reloadMissingImages(k: ManagementContext): Promise<void> {
  await k.jobQueue.enqueue('images_reload', {}, { key: 'images_reload', maxAttempts: 2 });
}

export const runCatalogSyncNow = (k: ManagementContext) => k.jobState.advanceSchedule('csv_sync');

/** Even beyond the daily quota. */
export async function retryBrickset(k: ManagementContext, sn: string) {
  await k.externalSources.resetQuota('brickset');
  await k.externalSources.brickset.now(sn);
}

export async function removeBrickset(k: ManagementContext, sn: string) {
  await k.externalSources.sources.fromRetryQueue(sn);
  await k.instructions.enqueueInstruction(sn, { fallbackOnly: true });
}

/** The open scheduled job gets the new appointment immediately. */
export async function setJobSchedule(
  k: ManagementContext,
  name: string,
  time: string | null | undefined,
  minutes: number | string | null | undefined,
) {
  const daily = DAILY_JOBS.find(j => j.monitorKey === name);
  if (daily) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
    if (!m || +(m[1] ?? '') > 23 || +(m[2] ?? '') > 59) failDomain('invalid', 'time_invalid');
    await k.settings.setGlobalValue(
      `job_time_${daily.name}`,
      `${String(+(m[1] ?? '')).padStart(2, '0')}:${String(+(m[2] ?? '')).padStart(2, '0')}`,
    );
  } else if (name === 'priceJob') {
    await k.settings.setGlobalValue(
      'price_job_interval_minutes',
      String(Math.max(5, parseInt(String(minutes), 10) || 60)),
    );
  } else {
    failDomain('invalid', 'unknown_job');
  }
  await rescheduleJobs(k);
}

export async function rescheduleJobs(k: ManagementContext) {
  await k.jobState.scheduleChanged('csv_sync');
  await k.jobState.scheduleChanged('prices');
  await k.externalSources.brickset.prefer(await k.externalSources.brickset.dueFrom(false));
}

/** A set is finished with original AND preview; withdrawn negative results
 * are counted as well. */
export async function queueCatalogImages(k: ManagementContext, allAgain: boolean) {
  const toForgotten = await (allAgain ? k.management.setImageMisses() : k.management.setImageMissesWithout404());
  const discarded = toForgotten.length ? await k.imageMisses.forgetMissing(toForgotten.map(r => r.cache_key)) : 0;
  // What is already finished is not queued again.
  const present: Set<string> = new Set();
  try {
    const names = new Set<string>(await fs.promises.readdir(SET_IMAGES_DIR));
    // If the preview is missing, the set stays in the queue; the job then does not
    // load again.
    for (const n of names) {
      if (!n.endsWith('_thumb.jpg')) continue;
      const basis = n.slice(0, -'_thumb.jpg'.length);
      if (names.has(`${basis}.jpg`)) present.add(basis);
    }
  } catch (e) {
    // Without a folder nothing is finished yet; every other read error goes into the log.
    withoutMissingFile('management:read-previews')(e);
  }

  const candidates = await k.management.catalogImageCandidates();

  // The same naming rule as downloadSetImage(), otherwise the comparison would find nothing.
  const fileName = (sn: string) => String(sn).replace(/[^a-z0-9-]/gi, '_');
  const openSets: string[] = [];
  const openUrls: string[] = [];
  for (const k of candidates) {
    if (present.has(fileName(k.set_num))) continue;
    openSets.push(k.set_num);
    openUrls.push(k.set_img_url);
  }

  let newEnqueued = 0;
  if (openUrls.length) {
    newEnqueued = await k.images.catalogImagesReserve(openUrls, openSets);
    await k.images.imageDemandKick();
  }
  const open = await k.management.openImageJobs();
  // "Hours or days?" is the first question; the rate comes from the job itself.
  const perMinute = requestsPerMinute();
  return {
    queued: newEnqueued,
    pending: open?.n ?? 0,
    skipped: candidates.length - openUrls.length,
    // Without the number it would stay unclear why images considered missing are pending again.
    discarded,
    duration_minutes: Math.ceil((open?.n ?? 0) / perMinute),
  };
}
/** Without a set list not the whole table: the preview notes have a
 * different purpose and only disappear on request (`thumbs`). */
export async function forgetImageMisses(
  k: ManagementContext,
  sets: string[] | null,
  previews: boolean,
): Promise<number> {
  const v = k.management;
  const key = sets?.length ? sets.map(sn => `set:${sn}`) : (await v.setImageMisses()).map(r => r.cache_key);
  if (previews) key.push(...(await v.thumbnailImageMisses()).map(r => r.cache_key));
  return key.length ? k.imageMisses.forgetMissing(key) : 0;
}

export function serverLogSince(k: ManagementContext, minutes: number) {
  return k.management.logSince(minutes);
}
