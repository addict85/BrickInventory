/** The sign-in facade: credentials check, tokens and their rotation, QR pairing, new-device notices. */
import { bindAll, bound, type Inspect } from '../../infra/area';
import type { DevicesServices } from '../../devices';
import { confirmThrottled } from '../credentials';
import {
  checkToken,
  confirmPairing,
  deleteToken,
  discardPickup,
  fetchQrToken,
  pairingState,
  rejectPairing,
  reportDevice,
  rotateToken,
  serverProof,
  tokenDetails,
  tokenValid,
  userForToken,
} from '../deviceAuth';
import { buildAccountArea, type AccountContext, type AccountDependencies } from '../context';
import * as loginCheck from './loginCheck';
import * as loginFlow from './loginFlow';
import { confirmDevice } from './signInNotices';

export function createLogin(a: AccountDependencies, inspect?: Inspect<AccountContext>) {
  return buildAccountArea(
    a,
    (k: AccountContext) => ({
      ...bindAll(k, loginCheck, ['verifyEmailToken', 'checkCredentials']),
      changeOwnPassword: bound(k)(loginFlow.changeOwnPasswordChecked),
      ...bindAll(k, loginFlow, ['loginResponse', 'devicesTokenIssue', 'createQrAccess', 'pairingComparison']),
      confirmDevice: bound(k)(confirmDevice),
      // The step guard (http/stepGuard.ts) asks whether the request may proceed; the rule lives in devices.
      checkApproval: (...x: Parameters<DevicesServices['checkApproval']>) => k.devices.checkApproval(...x),
      openProvenApproval: (...x: Parameters<DevicesServices['openProvenApproval']>) =>
        k.devices.openProvenApproval(...x),
      // Every bearer request of a bound family (http/requestProof.ts); the rule lives in devices.
      checkRequestProof: (...x: Parameters<DevicesServices['checkRequestProof']>) => k.devices.checkRequestProof(...x),
      proofOrigin: () => k.devices.proofOrigin(),
      bindNonce: () => k.devices.bindNonce(),
      bindAtSignIn: (...x: Parameters<DevicesServices['bindAtSignIn']>) => k.devices.bindAtSignIn(...x),
      checkToken: bound(k)(checkToken),
      rotateToken: bound(k)(rotateToken),
      deleteToken: bound(k)(deleteToken),
      serverProof: bound(k)(serverProof),
      userForToken: bound(k)(userForToken),
      tokenValid: bound(k)(tokenValid),
      tokenDetails: bound(k)(tokenDetails),
      reportDevice: bound(k)(reportDevice),
      fetchQrToken: bound(k)(fetchQrToken),
      discardPickup: bound(k)(discardPickup),
      pairingState: bound(k)(pairingState),
      confirmPairing: bound(k)(confirmPairing),
      rejectPairing: bound(k)(rejectPairing),
      confirmThrottled: bound(k)(confirmThrottled),
      // The HTTP side (http/) has no context; it measures sessions and proofs with the same time.
      clock: k.clock,
    }),
    inspect,
  );
}

export type LoginServices = ReturnType<typeof createLogin>;
