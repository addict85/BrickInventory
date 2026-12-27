/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { AcceptedAppConfig, AddressConfig, DeviceKeyConfig } from '../infra/config';
import type { Clock } from '../infra/clock';
import type { Database } from '../../db/database';
import { asSystem, bound, type Context } from '../infra/area';
import type { JobsServices, JobStateServices } from '../jobQueue';
import * as deviceKey from './repository/deviceKeys';
import * as requestKey from './repository/requestKeys';

export interface DevicesDependencies {
  config: Readonly<DeviceKeyConfig & AcceptedAppConfig & AddressConfig>;
  db: Database;
  clock: Clock;
  /** The run state holds the attestation's revocation list (src/catalogSync/revocationList.ts loads it). */
  jobQueue: JobsServices;
  jobState: JobStateServices;
}

/** Keys and approvals are under row security; checking happens before the request carries an account. */
const WITHOUT_ACCOUNT = 'Sign-in or token check: there is no account yet for row security to apply to';

export const access = (db: Database) => ({
  deviceKeys: {
    familyOfTokens: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyOfTokens),
    familyKey: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyKey),
    familyKeyEntry: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyKeyEntry),
    createKey: asSystem(db, WITHOUT_ACCOUNT, deviceKey.createKey),
    createNonce: asSystem(db, WITHOUT_ACCOUNT, deviceKey.createNonce),
    familyQrNonce: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyQrNonce),
    takeNonce: asSystem(db, WITHOUT_ACCOUNT, deviceKey.takeNonce),
    createChallenge: asSystem(db, WITHOUT_ACCOUNT, deviceKey.createChallenge),
    takeChallenge: asSystem(db, WITHOUT_ACCOUNT, deviceKey.takeChallenge),
    openApproval: asSystem(db, WITHOUT_ACCOUNT, deviceKey.openApproval),
    useApproval: asSystem(db, WITHOUT_ACCOUNT, deviceKey.useApproval),
  },
  requestKeys: {
    familyRequestKey: asSystem(db, WITHOUT_ACCOUNT, requestKey.familyRequestKey),
    boundFamilies: bound(db)(requestKey.boundFamilies),
    unboundFamilies: asSystem(
      db,
      'Admin: counts the unbound app accesses of every account',
      requestKey.unboundFamilies,
    ),
    unattestedFamilies: asSystem(
      db,
      'Admin: counts the app accesses of every account bound without attestation',
      requestKey.unattestedFamilies,
    ),
    createRequestKey: asSystem(db, WITHOUT_ACCOUNT, requestKey.createRequestKey),
    takeProofNonce: asSystem(db, WITHOUT_ACCOUNT, requestKey.takeProofNonce),
    cleanupProofNonces: asSystem(db, 'Cleanup across all accounts', requestKey.cleanupProofNonces),
  },
});
export type DevicesContext = Context<DevicesDependencies, ReturnType<typeof access>>;
