/** The own instructions facade: PDF files an account keeps for its sets, beside the shared ones. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as instructions from './instructions';

export function createSetInstructions(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      rememberInstruction: bound(sk)(instructions.rememberInstruction),
      deleteInstruction: bound(sk)(instructions.deleteInstruction),
      reloadInstructions: bound(sk)(instructions.reloadInstructions),
    }),
    inspect,
  );
}

export type SetInstructionsServices = ReturnType<typeof createSetInstructions>;
