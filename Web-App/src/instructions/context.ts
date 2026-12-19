/** What the services receive; separate from area.ts so that no import cycle arises. */
import { bound, withContract, type Context } from '../infra/area';
import type { InstructionsReadContract } from './readContract';
import type { Compartments } from '../infra/cache';
import type { ThrottleServices } from '../throttle';
import type { Db } from '../../db/database';
import type { ExternalSourcesServices } from '../externalSources';
import type { JobsServices, JobTrackingServices } from '../jobQueue';
import type { CatalogServices, CatalogPiecesServices } from '../catalog';
import type { CatalogSyncServices } from '../catalogSync';
import * as instructions from './repository/instructions';
import type { Clock } from '../infra/clock';

export interface InstructionsDependencies {
  clock: Clock;
  db: Db;
  compartments: Compartments;
  /** Clients, quota and throttles of this set of services (src/externalSources). */
  externalSources: ExternalSourcesServices;
  jobQueue: JobsServices;
  jobTracking: JobTrackingServices;
  throttle: ThrottleServices;
  /** Part and figure images of the parts-list PDF are entered in the catalog. */
  catalog: CatalogServices;
  catalogPieces: CatalogPiecesServices;
  /** Images of the parts-list PDF and the Brickset details of a set come from the sync. */
  catalogSync: CatalogSyncServices;
  readContract: InstructionsReadContract;
}

export const access = (db: Db, l: InstructionsReadContract) => ({
  instructions: {
    countInstructions: bound(db)(instructions.countInstructions),
    instructionsForSet: bound(db)(instructions.instructionsForSet),
    deleteInstructionsForSet: bound(db)(instructions.deleteInstructionsForSet),
    hasBrickinstructions: bound(db)(instructions.hasBrickinstructions),
    rememberInstruction: bound(db)(instructions.storeInstruction),
    setInstructionFile: bound(db)(instructions.setInstructionFile),
    renumberShared: bound(db)(instructions.renumberShared),
    setsWithoutInstructionFetch: withContract(db, l)(instructions.setsWithoutInstructionFetch),
  },
});
export type InstructionsContext = Context<InstructionsDependencies, ReturnType<typeof access>>;
