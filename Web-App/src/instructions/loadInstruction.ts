/** Brickset and brickinstructions.com want spacing: after a real fetch
 * the whole kind pauses for 15 seconds, after a Cloudflare block for 5–20
 * minutes and then until the next day. */
import { withSessionLock } from '../../db/txLock';
import {
  loadSetInstructions,
  lastFetchWasExternal,
  instructionCount,
  scrapeInstructionsFromFallback,
} from './instructions';
import { errorMessage } from '../infra/error';
import { asFetchError } from '../externalSources';
import { type Payload, type JobRun, JobMove, textPart } from '../jobQueue';
import { LOCKS } from '../infra/lockNamespaces';
import type { InstructionsContext } from './context';
import { log } from '../infra/log';

const TICK_AFTER_FETCH_MS = 15_000;
/** Pauses after the first to fourth Cloudflare block; after that until tomorrow. */
const CF_PAUSES_MS = [5, 10, 15, 20].map(min => min * 60 * 1000);

/** 00:05: by then the daily quota is free again.
 * @internal only tests read it */
export function nextDayStart(now: Date): Date {
  const row = new Date(now);
  row.setHours(0, 5, 0, 0);
  if (row <= now) row.setDate(row.getDate() + 1);
  return row;
}

/** Two job processes should not share the tick; own connection,
 * because advisory locks are bound to the session. */
function withLock<T>(k: InstructionsContext, run: () => Promise<T>): Promise<T> {
  return withSessionLock(k.db, LOCKS.INSTRUCTION_QUEUE, run, () => {
    throw new JobMove(new Date(k.clock.now() + TICK_AFTER_FETCH_MS), 'Anleitungen laufen in einem anderen Prozess');
  });
}

async function reportInstructions(k: InstructionsContext, setNumber: string, run?: JobRun): Promise<void> {
  const row = await k.jobQueue.countKind('instructions');
  const open = row.pending + row.running,
    total = open + row.done + row.error;
  await run?.progress?.({
    done: total - open + 1,
    total,
    text: open > 1 ? `${setNumber} · ${open - 1} ausstehend` : 'Alle erledigt',
    parts: [open > 1 ? textPart('instruction_pending', { set: setNumber, n: open - 1 }) : textPart('all_done')],
  });
}

/** Throttling postpones the job without counting it as an attempt. */
async function loadInstruction(k: InstructionsContext, n: Payload<'instructions'>, run?: JobRun): Promise<void> {
  const sn = n.set_number;
  if ((await instructionCount(k, sn)) > 0) return;
  if (n.nur_ausweichquelle) {
    await scrapeInstructionsFromFallback(k, sn);
    return;
  }
  await withLock(k, async () => {
    try {
      // The spacing is kept by the kind's pause, not by the function.
      const count = await loadSetInstructions(k, sn, true);
      log.info(`[instr-queue] ${sn}: ${count} instructions`);
      if (await k.jobQueue.readPause('instructions')) await k.jobQueue.endPause('instructions');
      if (lastFetchWasExternal(k))
        await k.jobQueue.pauseKind(
          'instructions',
          new Date(k.clock.now() + TICK_AFTER_FETCH_MS),
          'Abstand zwischen zwei Abrufen',
        );
      await reportInstructions(k, sn, run);
    } catch (e) {
      await pauseOnThrottle(k, e, run);
      throw e;
    }
  });
}

/** Cloudflare pauses in growing steps, a daily limit until tomorrow; both postpone the job (JobMove). */
async function pauseOnThrottle(k: InstructionsContext, e: unknown, run?: JobRun): Promise<void> {
  const msg = errorMessage(e) || '';
  if (asFetchError(e).isCloudflare || msg.includes('1015')) {
    const level = (await k.jobQueue.readPause('instructions'))?.level ?? 0;
    const stepped = level < CF_PAUSES_MS.length;
    const pausedUntil = stepped ? new Date(k.clock.now() + CF_PAUSES_MS[level]!) : nextDayStart(k.clock.date());
    const minutes = Math.round((CF_PAUSES_MS[level] ?? 0) / 60000);
    const reason = stepped
      ? `Cloudflare block: waiting ${minutes} min (attempt ${level + 1})`
      : 'Cloudflare block: paused until tomorrow';
    await k.jobQueue.pauseKind('instructions', pausedUntil, reason, stepped ? level + 1 : 0);
    await run?.progress?.({
      parts: [
        stepped ? textPart('cloudflare_wait', { min: minutes, attempt: level + 1 }) : textPart('cloudflare_tomorrow'),
      ],
    });
    log.info(`[instr-queue] ${reason}`);
    throw new JobMove(pausedUntil, reason);
  }
  if (msg.includes('daily limit') || msg.includes('rate limit') || msg.includes('429')) {
    const pausedUntil = nextDayStart(k.clock.date());
    await k.jobQueue.pauseKind('instructions', pausedUntil, 'daily quota used up');
    throw new JobMove(pausedUntil, 'daily quota used up');
  }
}

export { loadInstruction };
