import { withVersion } from '../contract/setNumber';
import { log } from '../infra/log';
import type { InstructionsContext } from './context';

/** A set is open at most once. @returns the identifier, or null if it is already open */
export async function enqueueInstruction(
  k: InstructionsContext,
  setNumber: string,
  o: { fallbackOnly?: boolean; now?: boolean } = {},
): Promise<string | null> {
  const n = withVersion(setNumber);
  if (o.now) await k.jobQueue.resubmission.now('instructions', `instructions:${n}`);
  return k.jobQueue.placeJobOne(
    'instructions',
    { set_number: n, ...(o.fallbackOnly ? { nur_ausweichquelle: true } : {}) },
    { key: `instructions:${n}`, maxAttempts: 3 },
  );
}

/** Not while a fetch is waiting or recently ran without a result — again
 * afterwards, as soon as the finished jobs expire. */
export async function backfillInstructions(k: InstructionsContext): Promise<void> {
  const missing = await k.instructions.setsWithoutInstructionFetch();
  if (missing.length) log.info(`[instr-queue] Enqueueing ${missing.length} sets missing instructions`);
  for (const set_number of missing) await enqueueInstruction(k, set_number);
}
