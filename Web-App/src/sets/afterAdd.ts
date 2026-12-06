/** As a job in the job process: a restart loses nothing, and a
 * failed import of parts or figures is retried. The
 * enrichments afterwards report their error without making the job fail. */
import { checkAbort, type JobRun } from '../jobQueue';
import { attempts } from '../infra/result';
import { setSupplement, type ReworkKind } from './addSet';
import { importMinifigs, importParts } from './setContentImport';
import { settleCapturedNumber } from './renumber';
import type { SetsContext } from './context';

async function pullAfter(
  sk: SetsContext,
  captured: string,
  userId: number,
  kindWish: ReworkKind,
  run?: JobRun,
): Promise<void> {
  // The CSV import leaves Brickset to its own follow-up (quota); the repair settles those numbers.
  const setNumber = kindWish === 'csv' ? captured : await settleCapturedNumber(sk, captured, userId);
  // Every kind: setErfassen() fetches nothing from the network, catalog and estimated price come from here.
  // If the catalog fails, the job tries again.
  await setSupplement(sk, setNumber, userId, null, kindWish !== 'csv');
  checkAbort(run);
  const kind = kindWish === 'ergaenzen' ? 'neu' : kindWish;
  // A failed step does not hold up the others, but it is recorded in the job's state.
  const without: string[] = [];
  const step = async (name: string, work: () => Promise<unknown>) => {
    if (!(await attempts(`rework:${name} ${setNumber}`, work)).ok) without.push(name);
  };
  // The figures in every branch: the import keeps the storage location of existing
  // figures, and that way a second capture catches up on what failed the first time.
  await importMinifigs(sk, setNumber, userId);
  await importParts(sk, setNumber, userId);
  checkAbort(run);

  if (kind === 'zweit') await step('bl-nummern', () => sk.catalogSync.reloadBlNumbers(run));
  if (kind === 'neu') {
    await step('preis', () => sk.finances.fetchPriceForSet(setNumber, userId));
    // Unreachable sources: the queue tries again later, and the detail can say so.
    await step('anleitung', () =>
      sk.instructions.loadSetInstructions(setNumber).catch(async (e: unknown) => {
        await sk.instructions.enqueueInstruction(setNumber);
        throw e;
      }),
    );
  } else {
    await step('anleitung-einreihen', () => sk.instructions.enqueueInstruction(setNumber));
  }
  checkAbort(run);
  await step('teile-anreichern', () => sk.catalogSync.enrichSetParts(setNumber));
  await step('figuren-anreichern', () => sk.catalogSync.enrichSetMinifigs(setNumber));
  // Brickset only fills gaps; the CSV import does not ask it when creating.
  if (kind === 'csv') await step('brickset', () => sk.catalogSync.fillFromBrickset(setNumber));
  checkAbort(run);
  await step('bilder', () => sk.catalogSync.loadSetImages(setNumber));
  if (without.length) await run?.progress?.({ text: `ohne ${without.join(', ')}`, without });
}

async function loadSetImages(k: SetsContext, setNumber: string, run?: JobRun): Promise<void> {
  await k.catalogSync.loadSetImages(setNumber);
  checkAbort(run);
  await k.catalogSync.enrichSetMinifigs(setNumber);
}

export { pullAfter, loadSetImages };
