/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { Db } from '../../db/database';
import { bindAllWithContract, bindAll, asSystem, bound, type Context } from '../infra/area';
import type { HouseholdReadContract } from './readContract';
import type { SettingsServices } from '../settings';
import type { Compartments } from '../infra/cache';
import * as repository from './repository/household';
import type { Clock } from '../infra/clock';

export interface HouseholdDependencies {
  clock: Clock;
  db: Db;
  /** The households' memory per access; createHousehold creates it. */
  compartments: Compartments;
  settings: SettingsServices;
  readContract: HouseholdReadContract;
}

// Invitations are only visible to their account (0115); whoever redeems is not part of it, cleanup applies to all.
const FOREIGN_INVITATION = 'Redeeming: the invitation belongs to the inviting account';
export const access = (db: Db, l: HouseholdReadContract) => ({
  repository: {
    ...bindAll(db, repository, ['subAccounts', 'parentAccounts', 'isLinked']),
    ...bindAllWithContract(db, l, repository, ['accountNames', 'accountName']),
    // Before joining, the invitee does not see the inviting account (0121).
    inviterName: bound(l)(asSystem(db, FOREIGN_INVITATION, repository.accountName)),
    cleanInvitationsOn: asSystem(db, 'Expired invitations of all accounts', repository.cleanInvitationsOn),
    createInvitation: bound(db)(repository.insertInvitation),
    receiptsInvitation: asSystem(db, FOREIGN_INVITATION, repository.receiptsInvitation),
    inviterToCode: asSystem(db, FOREIGN_INVITATION, repository.inviterToCode),
    giveInvitationFree: asSystem(db, FOREIGN_INVITATION, repository.giveInvitationFree),
    ...bindAll(db, repository, [
      'link',
      'separate',
      'resolveSubAccountAndInvitations',
      'deleteSeparatedHint',
      'openInvitations',
    ]),
    ...bindAllWithContract(db, l, repository, ['separateChains', 'entryOwner', 'userNames']),
  },
});
export type HouseholdContext = Context<HouseholdDependencies, ReturnType<typeof access>>;
