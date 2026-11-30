/** Every step reports its error and lets the others run; if one
 * fails, the worker repeats the whole run — all steps tolerate that. */
import { checkAbort, type JobRun } from '../jobQueue';
import { errorMessage } from '../infra/error';
import { cleanOldBackupsOn } from '../../db/migrate';
import type { ManagementContext } from './context';
import { log } from '../infra/log';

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
      ...k.account.onCleanupSteps('stuendlich'),
      ['Papierkorb', k.inventory.cleanTrashOn],
      ['PDF-Aufträge', k.catalog.pdf.cleanUp],
      ['alte Aufträge', k.jobQueue.cleanCompletedOn],
      ['verfallene Bildwünsche', k.images.deleteExpired],
      ['Idempotenzschlüssel', k.idempotency.cleanupIdempotency],
      ['PDF-Tickets und gelöschte Gutscheine', k.vouchers.cleanup],
    ],
    run,
  );
}

function cleanupDaily(k: ManagementContext, run?: JobRun): Promise<void> {
  return runSteps(
    [
      ['Preisverlauf', k.finances.deleteOldPrices],
      ...k.account.onCleanupSteps('taeglich'),
      ['Bild-Cache', () => k.images.cleanImageCacheOn(k.images.imageLimits().cacheMaxBytes, k.clock.now())],
      ['Kopien vor Migrationen', () => cleanOldBackupsOn(k.db)],
    ],
    run,
  );
}

export { cleanup, cleanupDaily };
