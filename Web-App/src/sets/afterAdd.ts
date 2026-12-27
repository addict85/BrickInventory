/** As a job in the job process: a restart loses nothing, and a
 * failed import of parts or figures is retried. The
 * enrichments afterwards report their error without making the job fail. */
import { checkAbort, progressWithout, type JobRun } from '../jobQueue';
import { attempt } from '../infra/result';
import { enrichSet, type ReworkKind } from './addSet';
import { importMinifigs, importParts } from './setContentImport';
import { settleCapturedNumber } from './renumber';
import type { SetsContext } from './context';

/** For the job's German text, which released apps show. */
const STEP_WORDS = {
  'bl-numbers': 'BrickLink-Nummern',
  price: 'Preis',
  instructions: 'Anleitung',
  'instructions-queue': 'Anleitung',
  'enrich-parts': 'Angaben zu den Teilen',
  'enrich-minifigs': 'Angaben zu den Minifiguren',
  brickset: 'Angaben von Brickset',
  images: 'Bilder',
} as const;

async function runFollowUpSteps(
  sk: SetsContext,
  captured: string,
  userId: number,
  requestedKind: ReworkKind,
  run?: JobRun,
): Promise<void> {
  // The CSV import leaves Brickset to its own follow-up (quota); the repair settles those numbers.
  const setNumber = requestedKind === 'csv' ? captured : await settleCapturedNumber(sk, captured, userId);
  // Every kind: acquireSet() fetches nothing from the network, catalog and estimated price come from here.
  // If the catalog fails, the job tries again.
  await enrichSet(sk, setNumber, userId, null, requestedKind !== 'csv');
  checkAbort(run);
  const kind = requestedKind === 'ergaenzen' ? 'neu' : requestedKind;
  // A failed step does not hold up the others, but it is recorded in the job's state.
  const missing: { code: string; word: string }[] = [];
  const step = async (code: keyof typeof STEP_WORDS, work: () => Promise<unknown>) => {
    if (!(await attempt(`rework:${code} ${setNumber}`, work)).ok) missing.push({ code, word: STEP_WORDS[code] });
  };
  // The figures in every branch: the import keeps the storage location of existing
  // figures, and that way a second capture catches up on what failed the first time.
  await importMinifigs(sk, setNumber, userId);
  await importParts(sk, setNumber, userId);
  checkAbort(run);

  if (kind === 'zweit') await step('bl-numbers', () => sk.catalogSync.reloadBlNumbers(run));
  if (kind === 'neu') {
    await step('price', () => sk.finances.fetchPriceForSet(setNumber, userId));
    // Unreachable sources: the queue tries again later, and the detail can say so.
    await step('instructions', () =>
      sk.instructions.loadSetInstructions(setNumber).catch(async (e: unknown) => {
        await sk.instructions.enqueueInstruction(setNumber);
        throw e;
      }),
    );
  } else {
    await step('instructions-queue', () => sk.instructions.enqueueInstruction(setNumber));
  }
  checkAbort(run);
  await step('enrich-parts', () => sk.catalogSync.enrichSetParts(setNumber));
  await step('enrich-minifigs', () => sk.catalogSync.enrichSetMinifigs(setNumber));
  // Brickset only fills gaps; the CSV import does not ask it when creating.
  if (kind === 'csv') await step('brickset', () => sk.catalogSync.fillFromBrickset(setNumber));
  checkAbort(run);
  await step('images', () => sk.catalogSync.loadSetImages(setNumber));
  if (missing.length) await run?.progress?.(progressWithout(missing));
}

async function loadSetImages(k: SetsContext, setNumber: string, run?: JobRun): Promise<void> {
  await k.catalogSync.loadSetImages(setNumber);
  checkAbort(run);
  await k.catalogSync.enrichSetMinifigs(setNumber);
}

export { runFollowUpSteps, loadSetImages };
