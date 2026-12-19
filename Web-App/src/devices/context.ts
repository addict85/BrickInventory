/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { AppConfig } from '../infra/config';
import type { Clock } from '../infra/clock';
import type { Db } from '../../db/database';
import { asSystem, bound, type Context } from '../infra/area';
import type { DevicesReadContract } from './readContract';
import type { JobsServices, JobStateServices } from '../jobQueue';
import * as deviceKey from './repository/deviceKeys';
import * as requestKey from './repository/requestKeys';

export interface DevicesDependencies {
  config: Readonly<AppConfig>;
  db: Db;
  clock: Clock;
  /** The run state holds the attestation's revocation list (catalog/revocationList.ts loads it). */
  jobQueue: JobsServices;
  jobState: JobStateServices;
  readContract: DevicesReadContract;
}

/** Keys and approvals are under row security; checking happens before the request carries an account. */
const WITHOUT_ACCOUNT = 'Sign-in or token check: there is no account yet for row security to apply to';

export const access = (db: Db, l: DevicesReadContract) => ({
  deviceKeys: {
    familyOfTokens: bound(l)(asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyOfTokens)),
    familyKey: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyKey),
    familyKeyEntry: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyKeyEntry),
    createKey: bound(l)(asSystem(db, WITHOUT_ACCOUNT, deviceKey.createKey)),
    createNonce: bound(l)(asSystem(db, WITHOUT_ACCOUNT, deviceKey.createNonce)),
    familyQrNonce: asSystem(db, WITHOUT_ACCOUNT, deviceKey.familyQrNonce),
    takeNonce: asSystem(db, WITHOUT_ACCOUNT, deviceKey.takeNonce),
    createChallenge: asSystem(db, WITHOUT_ACCOUNT, deviceKey.createChallenge),
    takeChallenge: asSystem(db, WITHOUT_ACCOUNT, deviceKey.takeChallenge),
    openRelease: asSystem(db, WITHOUT_ACCOUNT, deviceKey.openRelease),
    useRelease: asSystem(db, WITHOUT_ACCOUNT, deviceKey.useRelease),
  },
  requestKeys: {
    familyRequestKey: asSystem(db, WITHOUT_ACCOUNT, requestKey.familyRequestKey),
    boundFamilies: bound(db)(requestKey.boundFamilies),
    unboundFamilies: bound(l)(
      asSystem(db, 'Admin: counts the unbound app accesses of every account', requestKey.unboundFamilies),
    ),
    createRequestKey: bound(l)(asSystem(db, WITHOUT_ACCOUNT, requestKey.createRequestKey)),
    takeProofNonce: asSystem(db, WITHOUT_ACCOUNT, requestKey.takeProofNonce),
    cleanupProofNonces: asSystem(db, 'Cleanup across all accounts', requestKey.cleanupProofNonces),
  },
});
export type DevicesContext = Context<DevicesDependencies, ReturnType<typeof access>>;
