/** The area's factory. Each sub-area publishes its own facade (login, registration, admin, accesses);
 * this file builds them over one set of dependencies and adds the facade of the accounts themselves. */
import { bound, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import { accountJobKinds } from './jobs';
import * as accountNotice from './accountNotice';
import * as sideRuns from './sideRuns';
import * as accounts from './accounts';
import { accountThrottled, countRequest, sizeBcrypt, targetThrottled } from './credentials';
import { listenOnRevocation, createAccesses } from './accesses';
import {
  accountRemoveBy,
  approveLoginByLink,
  cancelTakeoverByLink,
  createAccountAdmin,
  lockByLink,
  revertEmailByLink,
} from './admin';
import { createLogin } from './login';
import { createRegistration } from './registration';
import { buildAccountArea, type AccountDependencies, type AccountContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<AccountContext> | undefined;

export function createAccount(a: Omit<AccountDependencies, 'compartments'>, inspect?: InspectFacade) {
  sizeBcrypt(a.config.bcryptWorker);
  const deps: AccountDependencies = { ...a, compartments: new Compartments() };
  return {
    account: buildAccountArea(deps, accountServices, inspect?.('account')),
    login: createLogin(deps, inspect?.('login')),
    registration: createRegistration(deps, inspect?.('registration')),
    accountAdmin: createAccountAdmin(deps, inspect?.('accountAdmin')),
    accesses: createAccesses(deps, inspect?.('accesses')),
  };
}

/** The accounts themselves: profile, list, notices, links from mails and the side runs of cleanup. */
function accountServices(k: AccountContext) {
  return {
    onCleanupSteps: bound(k)(sideRuns.onCleanupSteps),
    addressHints: bound(k)(sideRuns.addressHints),
    accountsList: bound(k)(accounts.accountsList),
    profile: bound(k)(accounts.profile),
    changeProfile: bound(k)(accounts.changeProfile),
    accountSummary: bound(k)(accounts.accountSummary),
    accountDetail: bound(k)(accounts.accountDetail),
    accountExists: bound(k)(accounts.accountExists),
    passwordSwitchDue: bound(k)(accounts.passwordSwitchDue),
    accountConfigured: bound(k)(accounts.accountConfigured),
    openFactorRequired: bound(k)(accounts.openFactorRequired),
    passkeyOnlyState: bound(k)(accounts.passkeyOnlyState),
    setPasskeyOnly: bound(k)(accounts.setPasskeyOnly),
    addAccount: bound(k)(accounts.addAccount),
    removeAccount: bound(k)(accountRemoveBy),
    jobKinds: () => accountJobKinds(k),
    adminHintInBackground: bound(k)(accountNotice.adminHintInBackground),
    hintInBackground: bound(k)(accountNotice.hintInBackground),
    joinHousehold: bound(k)(accountNotice.joinHousehold),
    countRequest: bound(k)(countRequest),
    targetThrottled: bound(k)(targetThrottled),
    accountThrottled: bound(k)(accountThrottled),
    cancelTakeoverByLink: bound(k)(cancelTakeoverByLink),
    revertEmailByLink: bound(k)(revertEmailByLink),
    approveLoginByLink: bound(k)(approveLoginByLink),
    lockByLink: bound(k)(lockByLink),
    listenOnRevocation: bound(k)(listenOnRevocation),
    // The HTTP side (http/) has no context; it measures sessions and proofs with the same time.
    clock: k.clock,
  };
}

type AccountAreas = ReturnType<typeof createAccount>;
export type AccountServices = AccountAreas['account'];
export type { LoginServices } from './login';
export type { RegistrationServices } from './registration';
export type { AccountAdminServices } from './admin';
export type { AccessesServices } from './accesses';
/** What the HTTP side of the area (http/) needs: the accounts, sign-in and the accesses. */
export type AccountEdge = Pick<AccountAreas, 'account' | 'login' | 'accesses'>;
