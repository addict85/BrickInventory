/** Every service takes the context; rules without a database live in rules.ts. */
import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as household from './household';
import { access, type HouseholdDependencies, type HouseholdContext } from './context';

export type { HouseholdDependencies, HouseholdContext } from './context';

export function createHousehold(a: Omit<HouseholdDependencies, 'compartments'>, inspect?: Inspect<HouseholdContext>) {
  return buildArea(
    { ...a, compartments: new Compartments() },
    (db: Database) => access(db, a.readContract),
    (k: HouseholdContext) => ({
      ...bindAll(k, household, [
        'reportHouseholdChange',
        'writeScope',
        'householdMembers',
        'createInvitation',
        'checkInvitation',
        'redeemInvitation',
        'unlinkAccounts',
        'unlinkForeignAccess',
        'discardSeparated',
        'householdStatus',
      ]),
      parentNamesOf: (uid: number) => k.repository.parentNames(uid),
      ...bindAll(k, household, [
        'scopeIds',
        'scopeFrom',
        'writeScopeFrom',
        'seesAccount',
        'writeTarget',
        'writeTargetOrNull',
        'moveSource',
        'onHouseholdChange',
        'listenOnChanges',
      ]),
      attachOwners: bound(k)(household.attachOwners),
    }),
    inspect,
  );
}

export type HouseholdServices = ReturnType<typeof createHousehold>;
