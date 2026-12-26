/** Every step reports its error and lets the others run; if one
 * fails, the worker repeats the whole run — all steps tolerate that. */
import { checkAbort, type JobRun } from '../jobQueue';
import { errorMessage } from '../infra/error';
import { cleanOldBackupsOn } from '../../db/migrate';
import type { ManagementContext } from './context';
import { deleteOldLines, log } from '../infra/log';

type Step = [name: string, run: () => Promise<unknown>];

async function runSteps(steps: Step[], job?: JobRun): Promise<void> {
  const error: string[] = [];
  for (const [name, run] of steps) {
    checkAbort(job);
    try {
      const n = await run();
      if (typeof n === 'number' && n > 0) log.info(`[cleanup] ${name}: ${n} removed`);
    } catch (e) {
      error.push(`${name}: ${errorMessage(e)}`);
    }
  }
  if (error.length) throw new Error(error.join('; '));
}

function cleanup(k: ManagementContext, run?: JobRun): Promise<void> {
  return runSteps(
    [
      ...k.account.onCleanupSteps('hourly'),
      ['trash', k.inventoryTrash.cleanTrashOn],
      ['PDF jobs', k.instructions.pdf.cleanUp],
      ['old jobs', k.jobAdmin.cleanCompletedOn],
      ['expired image requests', k.images.deleteExpired],
      ['idempotency keys', k.idempotency.cleanupIdempotency],
      ['PDF tickets and deleted vouchers', k.vouchers.cleanUp],
      ['application log', () => deleteOldLines(k.db)],
      ['upload sizes', () => measureUploadSizes(k)],
    ],
    run,
  );
}

/** Not a removal: logged on its own, so the step's count does not read as deleted files. */
async function measureUploadSizes(k: ManagementContext): Promise<void> {
  const n = (await k.sets.uploads.measureUploads()) + (await k.vouchers.measurePdfs());
  if (n) log.info(`[cleanup] upload sizes: ${n} files measured`);
}

function cleanupDaily(k: ManagementContext, run?: JobRun): Promise<void> {
  return runSteps(
    [
      ['price history', k.finances.deleteOldPrices],
      ...k.account.onCleanupSteps('daily'),
      ['image cache', () => k.images.cleanImageCacheOn(k.images.imageLimits().cacheMaxBytes, k.clock.now())],
      ['copies before migrations', () => cleanOldBackupsOn(k.db)],
    ],
    run,
  );
}

export { cleanup, cleanupDaily };
