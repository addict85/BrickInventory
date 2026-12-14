/** The area's factory: services as a closure over k (buildArea, src/infra/area.ts). */
import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as instructions from './instructions';
import * as instructionJob from './instructionJob';
import * as pdfJobs from './pdf/pdfJobs';
import { instructionJobKinds } from './jobs';
import { access, type InstructionsDependencies, type InstructionsContext } from './context';

export type { InstructionsDependencies, InstructionsContext } from './context';

export function createInstructions(
  a: Omit<InstructionsDependencies, 'compartments'>,
  inspect?: Inspect<InstructionsContext>,
) {
  return buildArea(
    { ...a, compartments: new Compartments() },
    (db: Db) => access(db, a.readContract),
    instructionServices,
    inspect,
  );
}

function instructionServices(k: InstructionsContext) {
  return {
    backfillInstructions: bound(k)(instructionJob.backfillInstructions),
    enqueueInstruction: bound(k)(instructionJob.enqueueInstruction),
    instructionCount: bound(k)(instructions.instructionCount),
    renumberSharedInstructions: k.instructions.renumberShared,
    instructionsToSet: bound(k)(instructions.instructionsToSet),
    instructionFetchState: bound(k)(instructions.instructionFetchState),
    instructionNewLoadAllowed: bound(k)(instructions.instructionNewLoadAllowed),
    deleteInstructions: bound(k)(instructions.deleteInstructions),
    loadSetInstructions: bound(k)(instructions.loadSetInstructions),
    /** PDF jobs of an account: trigger, track, discard; the cleanup across all. */
    pdf: {
      start: bound(k)(pdfJobs.startPdfJob),
      read: bound(k)(pdfJobs.readJob),
      finishedFile: bound(k)(pdfJobs.finishedFile),
      remove: bound(k)(pdfJobs.deleteJob),
      cleanUp: bound(k)(pdfJobs.cleanOldPdfJobs),
    },
    jobKinds: () => instructionJobKinds(k),
  };
}

export type InstructionsServices = ReturnType<typeof createInstructions>;
