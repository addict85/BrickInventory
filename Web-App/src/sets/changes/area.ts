/** The set list changes facade: what the app's offline gallery fetches instead of every page again. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import type { SetsContext, SetsDependencies } from '../context';
import { setsChangesQuery } from './changes';

export function createSetChanges(a: SetsDependencies, inspect?: Inspect<SetsContext>) {
  return buildArea(
    a,
    () => ({}),
    (sk: SetsContext) => ({
      readSetsChanges: bound(sk)(setsChangesQuery),
    }),
    inspect,
  );
}

export type SetChangesServices = ReturnType<typeof createSetChanges>;
