import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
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
    (db: Database) => access(db, a.readContract),
    instructionServices,
    inspect,
  );
}

function instructionServices(k: InstructionsContext) {
  return {
    ...bindAll(k, instructionJob),
    ...bindAll(k, instructions, ['instructionCount']),
    renumberSharedInstructions: k.instructions.renumberShared,
    ...bindAll(k, instructions, [
      'instructionsToSet',
      'instructionFetchState',
      'instructionNewLoadAllowed',
      'deleteInstructions',
      'loadSetInstructions',
    ]),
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
