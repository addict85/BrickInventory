/** The registration facade: sign-up, confirmation and reset links, the first administrator. */
import { bindAll, bound, type Inspect } from '../../infra/area';
import { setPasswordPerLink } from '../accounts';
import { buildAccountArea, type AccountContext, type AccountDependencies } from '../context';
import * as registrationFlow from './registrationFlow';
import { createStartAdmin } from './startAdmin';

export function createRegistration(a: AccountDependencies, inspect?: Inspect<AccountContext>) {
  return buildAccountArea(
    a,
    (k: AccountContext) => ({
      ...bindAll(k, registrationFlow),
      setPasswordPerLink: bound(k)(setPasswordPerLink),
      createStartAdmin: bound(k)(createStartAdmin),
    }),
    inspect,
  );
}

export type RegistrationServices = ReturnType<typeof createRegistration>;
