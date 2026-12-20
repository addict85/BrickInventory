import type { Db } from '../../db/database';
import { bindAll, buildArea, type Inspect } from '../infra/area';
import * as deviceChallenge from './deviceChallenge';
import * as requestProof from './requestProof';
import { access, type DevicesDependencies, type DevicesContext } from './context';

export type { DevicesDependencies, DevicesContext } from './context';

export function createDevices(a: DevicesDependencies, inspect?: Inspect<DevicesContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: DevicesContext) => ({
      ...bindAll(k, deviceChallenge, [
        'newNonce',
        'depositKey',
        'newChallenge',
        'resolveOne',
        'checkApproval',
        'openProvenRelease',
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
    }),
    inspect,
  );
}

export type DevicesServices = ReturnType<typeof createDevices>;
