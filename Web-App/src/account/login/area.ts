/** The sign-in facade: credentials check, tokens and their rotation, QR pairing, new-device notices. */
import { bound, type Inspect } from '../../infra/area';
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
      verifyEmailToken: bound(k)(loginCheck.verifyEmailToken),
      checkCredentials: bound(k)(loginCheck.checkCredentials),
      changeOwnPassword: bound(k)(loginFlow.changeOwnPasswordChecked),
      loginResponse: bound(k)(loginFlow.loginResponse),
      devicesTokenIssue: bound(k)(loginFlow.devicesTokenIssue),
      createQrAccess: bound(k)(loginFlow.createQrAccess),
      pairingComparison: bound(k)(loginFlow.pairingComparison),
      confirmDevice: bound(k)(confirmDevice),
      // The step guard (http/stepGuard.ts) asks whether the request may proceed; the rule lives in devices.
      checkApproval: (...x: Parameters<DevicesServices['checkApproval']>) => k.devices.checkApproval(...x),
      openProvenRelease: (...x: Parameters<DevicesServices['openProvenRelease']>) => k.devices.openProvenRelease(...x),
      // Every bearer request of a bound family (http/requestProof.ts); the rule lives in devices.
      checkRequestProof: (...x: Parameters<DevicesServices['checkRequestProof']>) => k.devices.checkRequestProof(...x),
      bindNonce: () => k.devices.bindNonce(),
      bindAtSignIn: (...x: Parameters<DevicesServices['bindAtSignIn']>) => k.devices.bindAtSignIn(...x),
      checkToken: bound(k)(checkToken),
      rotateToken: bound(k)(rotateToken),
      deleteToken: bound(k)(deleteToken),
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
