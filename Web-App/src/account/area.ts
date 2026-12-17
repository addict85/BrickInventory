/** The area's factory: services as closures over k (buildArea, src/infra/area.ts). */
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as loginCheck from './login/loginCheck';
import * as loginFlow from './login/loginFlow';
import * as deviceAuth from './deviceAuth';
import { accountJobKinds } from './jobs';
import * as accountNotice from './accountNotice';
import * as signInNotices from './login/signInNotices';
import * as sideRuns from './sideRuns';
import * as changeProfile from './accounts/changeProfile';
import * as loginLimiter from './credentials/loginLimiter';
import * as registrationFlow from './registration/registrationFlow';
import * as adminActions from './admin/adminActions';
import * as adminLog from './accounts/adminLog';
import * as accessEnd from './accesses/accessEnd';
import * as targetThrottle from './credentials/targetThrottle';
import * as passwordConfirmation from './credentials/passwordConfirmation';
import * as session from './session';
import * as accessesService from './accesses/accesses';
import * as startAdminService from './registration/startAdmin';
import * as accountsService from './accounts/accounts';
import type { DevicesServices } from '../devices';
import type { Db } from '../../db/database';
import { access, type AccountDependencies, type AccountContext } from './context';
import { sizeBcrypt } from './credentials/bcryptLimit';

export type { AccountDependencies, AccountContext } from './context';

export function createAccount(a: Omit<AccountDependencies, 'compartments'>, inspect?: Inspect<AccountContext>) {
  sizeBcrypt(a.config.bcryptWorker);
  return buildArea(
    { ...a, compartments: new Compartments() },
    (db: Db) => access(db, a.endShares),
    (k: AccountContext) => ({
      ...loginAndDevices(k),
      ...accounts(k),
      admin: management(k),
      sessions: sessions(k),
      // The HTTP side (http/) has no context; it measures sessions and proofs with the same time.
      clock: k.clock,
    }),
    inspect,
  );
}

/** Login, devices and tokens. */
function loginAndDevices(k: AccountContext) {
  return {
    verifyEmailToken: bound(k)(loginCheck.verifyEmailToken),
    checkCredentials: bound(k)(loginCheck.checkCredentials),
    changeOwnPassword: bound(k)(loginFlow.changeOwnPasswordChecked),
    loginResponse: bound(k)(loginFlow.loginResponse),
    devicesTokenIssue: bound(k)(loginFlow.devicesTokenIssue),
    createQrAccess: bound(k)(loginFlow.createQrAccess),
    // The step guard (http/stepGuard.ts) asks the account whether the request may proceed; the rule lives in devices.
    checkApproval: (...a: Parameters<DevicesServices['checkApproval']>) => k.devices.checkApproval(...a),
    openProvenRelease: (...a: Parameters<DevicesServices['openProvenRelease']>) => k.devices.openProvenRelease(...a),
    // Every bearer request of a bound family (http/requestProof.ts); the rule lives in devices.
    checkRequestProof: (...a: Parameters<DevicesServices['checkRequestProof']>) => k.devices.checkRequestProof(...a),
    checkToken: bound(k)(deviceAuth.checkToken),
    rotateToken: bound(k)(deviceAuth.rotateToken),
    deleteToken: bound(k)(deviceAuth.deleteToken),
    userForToken: bound(k)(deviceAuth.userForToken),
    tokenValid: bound(k)(deviceAuth.tokenValid),
  };
}

/** Accounts, accesses, administration and settings of the account. */
function accounts(k: AccountContext) {
  return {
    onCleanupSteps: bound(k)(sideRuns.onCleanupSteps),
    addressHints: bound(k)(sideRuns.addressHints),
    accountsList: bound(k)(accountsService.accountsList),
    profile: bound(k)(accountsService.profile),
    changeProfile: bound(k)(changeProfile.changeProfile),
    accountSummary: bound(k)(accountsService.accountSummary),
    accountDetail: bound(k)(accountsService.accountDetail),
    accountExists: bound(k)(accountsService.accountExists),
    passwordSwitchDue: bound(k)(accountsService.passwordSwitchDue),
    accountConfigured: bound(k)(accountsService.accountConfigured),
    openFactorRequired: bound(k)(accountsService.openFactorRequired),
    setPasswordPerLink: bound(k)(accountsService.setPasswordPerLink),
    addAccount: bound(k)(accountsService.addAccount),
    removeAccount: bound(k)(adminActions.accountRemoveBy),
    jobKinds: () => accountJobKinds(k),
    confirmDevice: bound(k)(signInNotices.confirmDevice),
    adminHintInBackground: bound(k)(accountNotice.adminHintInBackground),
    hintInBackground: bound(k)(accountNotice.hintInBackground),
    joinHousehold: bound(k)(accountNotice.joinHousehold),
    countRequest: bound(k)(loginLimiter.countRequest),
    cancelTakeoverByLink: bound(k)(adminActions.cancelTakeoverByLink),
    revertEmailByLink: bound(k)(adminActions.revertEmailByLink),
    approveLoginByLink: bound(k)(adminActions.approveLoginByLink),
    lockByLink: bound(k)(adminActions.lockByLink),
    reportDevice: bound(k)(deviceAuth.reportDevice),
    fetchQrToken: bound(k)(deviceAuth.fetchQrToken),
    discardPickup: bound(k)(deviceAuth.discardPickup),
    pairingState: bound(k)(deviceAuth.pairingState),
    confirmPairing: bound(k)(deviceAuth.confirmPairing),
    rejectPairing: bound(k)(deviceAuth.rejectPairing),
    tryRegistration: bound(k)(registrationFlow.tryRegistration),
    resendConfirmation: bound(k)(registrationFlow.resendConfirmation),
    resetLinkRequest: bound(k)(registrationFlow.resetLinkRequest),
    nameToConfirmation: bound(k)(registrationFlow.nameToConfirmation),
    accountToResetLink: bound(k)(registrationFlow.accountToResetLink),
    createStartAdmin: bound(k)(startAdminService.createStartAdmin),
    listenOnRevocation: bound(k)(accessEnd.listenOnRevocation),
    tokenDetails: bound(k)(deviceAuth.tokenDetails),
    targetThrottled: bound(k)(targetThrottle.targetThrottled),
    accountThrottled: bound(k)(targetThrottle.accountThrottled),
    confirmThrottled: bound(k)(passwordConfirmation.confirmThrottled),
  };
}

/** Sessions and app accesses of the own account. */
function sessions(k: AccountContext) {
  return {
    accessesList: bound(k)(accessesService.accessesList),
    endAccess: bound(k)(accessesService.endAccess),
    browserSessions: bound(k)(accessesService.browserSessions),
    endBrowserSession: bound(k)(accessesService.endBrowserSession),
    endOther: bound(k)(accessEnd.endOther),
    limit: bound(k)(accessEnd.limitSessions),
    versionFromDb: bound(k)(session.sessionVersionFromDb),
    currentVersion: bound(k)(session.currentSessionVersion),
  };
}

/** Administrators on foreign accounts: changes, takeovers and their log. */
function management(k: AccountContext) {
  return {
    unlockRegistration: bound(k)(adminActions.unlockRegistration),
    setActive: bound(k)(adminActions.setActive),
    setAdminRole: bound(k)(adminActions.setAdminRole),
    passwordByAdmin: bound(k)(adminActions.passwordByAdmin),
    factorByAdmin: bound(k)(adminActions.factorByAdmin),
    cancelTakeovers: bound(k)(adminActions.cancelTakeovers),
    rememberAdminAction: bound(k)(adminLog.rememberAdminAction),
    managementLog: bound(k)(adminLog.managementLog),
  };
}

export type AccountServices = ReturnType<typeof createAccount>;
