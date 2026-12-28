import type { Database } from '../../db/database';
import { bindAll, buildArea, type Inspect } from '../infra/area';
import * as deviceChallenge from './deviceChallenge';
import * as requestProof from './requestProof';
import { access, type DevicesDependencies, type DevicesContext } from './context';

export type { DevicesDependencies, DevicesContext } from './context';

export function createDevices(a: DevicesDependencies, inspect?: Inspect<DevicesContext>) {
  return buildArea(
    a,
    (db: Database) => access(db),
    (k: DevicesContext) => ({
      ...bindAll(k, deviceChallenge, [
        'newNonce',
        'depositKey',
        'newChallenge',
        'resolveOne',
        'checkApproval',
        'openProvenApproval',
        'nonceForQrToken',
      ]),
      ...bindAll(k, requestProof, [
        'depositRequestKey',
        'bindNonce',
        'bindAtSignIn',
        'checkRequestProof',
        'boundFamilies',
        'bindingOverview',
        'cleanupProofNonces',
      ]),
      // What GET /auth/me announces; without it an app keeps to version 2.
      proofOrigin: () => requestProof.proofOrigin(k),
    }),
    inspect,
  );
}

export type DevicesServices = ReturnType<typeof createDevices>;
