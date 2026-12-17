import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
import * as deviceChallenge from './deviceChallenge';
import * as requestProof from './requestProof';
import { access, type DevicesDependencies, type DevicesContext } from './context';

export type { DevicesDependencies, DevicesContext } from './context';

export function createDevices(a: DevicesDependencies, inspect?: Inspect<DevicesContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: DevicesContext) => ({
      newNonce: bound(k)(deviceChallenge.newNonce),
      depositKey: bound(k)(deviceChallenge.depositKey),
      newChallenge: bound(k)(deviceChallenge.newChallenge),
      resolveOne: bound(k)(deviceChallenge.resolveOne),
      checkApproval: bound(k)(deviceChallenge.checkApproval),
      openProvenRelease: bound(k)(deviceChallenge.openProvenRelease),
      nonceForQrToken: bound(k)(deviceChallenge.nonceForQrToken),
      depositRequestKey: bound(k)(requestProof.depositRequestKey),
      bindNonce: bound(k)(requestProof.bindNonce),
      bindAtSignIn: bound(k)(requestProof.bindAtSignIn),
      checkRequestProof: bound(k)(requestProof.checkRequestProof),
      boundFamilies: bound(k)(requestProof.boundFamilies),
      bindingOverview: bound(k)(requestProof.bindingOverview),
      cleanupProofNonces: bound(k)(requestProof.cleanupProofNonces),
    }),
    inspect,
  );
}

export type DevicesServices = ReturnType<typeof createDevices>;
