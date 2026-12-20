/** The own instructions facade: PDF files an account keeps for its sets, beside the shared ones. */
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as instructions from './instructions';

export function createSetInstructions(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      ...bindAll(sk, instructions, ['rememberInstruction', 'deleteInstruction', 'reloadInstructions']),
    }),
    inspect,
  );
}

export type SetInstructionsServices = ReturnType<typeof createSetInstructions>;
