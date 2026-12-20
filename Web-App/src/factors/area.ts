import { bindAll, buildArea, type Inspect } from '../infra/area';
import * as legacySecrets from './legacySecrets';
import * as passkeys from './passkeys';
import * as secondFactor from './secondFactor';
import { access, type FactorsDependencies, type FactorsContext } from './context';

export type { FactorsDependencies, FactorsContext } from './context';

/** Second factor and passkeys: their own tables, no account. When they apply is the account's call. */
export function createFactors(a: FactorsDependencies, inspect?: Inspect<FactorsContext>) {
  return buildArea(
    a,
    access,
    (k: FactorsContext) => ({
      ...bindAll(k, secondFactor, [
        'isActive',
        'activeAmong',
        'status',
        'beginSetup',
        'confirmSetup',
        'otpauthFor',
        'checkCode',
        'disable',
        'renewCodes',
      ]),
      ...bindAll(k, passkeys, [
        'registrationOptions',
        'verifyRegistration',
        'authenticationOptions',
        'verifyAuthentication',
        'accountPasskeys',
        'hasPasskeys',
        'deletePasskey',
        'revokePasskeys',
      ]),
      ...bindAll(k, legacySecrets),
    }),
    inspect,
  );
}

export type FactorsServices = ReturnType<typeof createFactors>;
