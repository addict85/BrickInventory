import { loadSetInstructions, instructionCount } from './instructions';
import { logAndContinue, reportError } from '../infra/error';
import { type Payload, checkAbort, type JobRun, JobMove } from '../jobQueue';
import type { InstructionsContext } from './context';
import { log } from '../infra/log';

/** Once the daily quota is used up, the whole kind waits until the
 * configured time of day; the attempt then does not count. */
async function bricksetFollowUp(k: InstructionsContext, n: Payload<'brickset'>, run?: JobRun): Promise<void> {
  const sn = n.set_number;
  try {
    const [limit, status] = await Promise.all([
      k.externalSources.quotaLimit('brickset'),
      k.externalSources.quotaStatus('brickset'),
    ]);
    if (Math.max(0, limit - (status.count || 0)) <= 0) {
      const pausedUntil = await k.externalSources.brickset.dueFrom(false);
      await k.jobQueue.pauseKind('brickset', pausedUntil, 'Brickset-Tageskontingent erschöpft');
      throw new JobMove(pausedUntil, 'Brickset-Tageskontingent erschöpft');
    }
  } catch (e) {
    if (e instanceof JobMove) throw e;
    reportError('brickset-retry:quota', e);
  }

  checkAbort(run);
  // If the quota runs out midway, setAngaben queues the set again itself.
  if (await k.catalogSync.fillFromBrickset(sn)) log.info(`[brickset] Retry OK: ${sn}`);
  checkAbort(run);
  if ((await instructionCount(k, sn)) === 0) {
    await loadSetInstructions(k, sn).catch(logAndContinue('brickset-retry:load-set-instructions'));
  }
  await k.jobQueue.pauseKind('brickset', new Date(k.clock.now() + 1000), 'Abstand zwischen zwei Abrufen');
}

export { bricksetFollowUp };
