/** The missing parts facade: what one copy of an owned set lacks, stored by the build list. */
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import * as missingParts from './missingParts';

export function createSetMissing(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      ...bindAll(sk, missingParts, ['readMissingParts', 'writeMissingParts']),
    }),
    inspect,
  );
}

export type SetMissingServices = ReturnType<typeof createSetMissing>;
