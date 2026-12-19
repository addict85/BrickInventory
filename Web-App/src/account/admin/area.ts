/** The administration facade: administrators acting on foreign accounts, their takeovers and log. */
import { bound, type Inspect } from '../../infra/area';
import { managementLog, rememberAdminAction } from '../accounts';
import { buildAccountArea, type AccountContext, type AccountDependencies } from '../context';
import * as adminActions from './adminActions';

export function createAccountAdmin(a: AccountDependencies, inspect?: Inspect<AccountContext>) {
  return buildAccountArea(
    a,
    (k: AccountContext) => ({
      unlockRegistration: bound(k)(adminActions.unlockRegistration),
      setActive: bound(k)(adminActions.setActive),
      setAdminRole: bound(k)(adminActions.setAdminRole),
      passwordByAdmin: bound(k)(adminActions.passwordByAdmin),
      factorByAdmin: bound(k)(adminActions.factorByAdmin),
      cancelTakeovers: bound(k)(adminActions.cancelTakeovers),
      withdrawAnnouncements: bound(k)(adminActions.withdrawAnnouncements),
      rememberAdminAction: bound(k)(rememberAdminAction),
      managementLog: bound(k)(managementLog),
    }),
    inspect,
  );
}

export type AccountAdminServices = ReturnType<typeof createAccountAdmin>;
