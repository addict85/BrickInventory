/** The administration facade: administrators acting on foreign accounts, their takeovers and log. */
import { bindAll, bound, type Inspect } from '../../infra/area';
import { managementLog, rememberAdminAction } from '../accounts';
import { buildAccountArea, type AccountContext, type AccountDependencies } from '../context';
import * as adminActions from './adminActions';

export function createAccountAdmin(a: AccountDependencies, inspect?: Inspect<AccountContext>) {
  return buildAccountArea(
    a,
    (k: AccountContext) => ({
      ...bindAll(k, adminActions, [
        'unlockRegistration',
        'setActive',
        'setAdminRole',
        'passwordByAdmin',
        'factorByAdmin',
        'cancelTakeovers',
        'withdrawAnnouncements',
      ]),
      rememberAdminAction: bound(k)(rememberAdminAction),
      managementLog: bound(k)(managementLog),
    }),
    inspect,
  );
}

export type AccountAdminServices = ReturnType<typeof createAccountAdmin>;
