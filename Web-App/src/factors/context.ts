/** What the services get; kept apart from area.ts so no import cycle forms. */
import type { AcceptedAppConfig, AddressConfig } from '../infra/config';
import type { Database } from '../../db/database';
import type { Clock } from '../infra/clock';
import { bindAll, asSystem, bound, type Context } from '../infra/area';
import type { SettingsServices } from '../settings';
import * as legacySecrets from './repository/legacySecrets';
import * as passkeys from './repository/passkeys';
import * as secondFactor from './repository/secondFactor';

export interface FactorsDependencies {
  clock: Clock;
  config: Readonly<AddressConfig & AcceptedAppConfig>;
  db: Database;
  settings: SettingsServices;
}

/** Row guard (0112): only a caller checking before login, or against a foreign account, gets the system frame. */
const NO_ACCOUNT = 'Login or token check: there is no account yet for the row guard to apply to';
const FOREIGN_ACCOUNT = 'Admin or forgot-password: changes an account the request does not carry';
const BEFORE_LOGIN = 'Login check: asks before the account is logged in';
const CODE_BEFORE_LOGIN = 'Login: checks the code before the account is logged in';
const REENCRYPT_ON_START = 'Start: re-encrypts every account’s secrets';

export const access = (db: Database) => ({
  legacySecrets: {
    legacyFactorSecrets: asSystem(db, REENCRYPT_ON_START, legacySecrets.legacyFactorSecrets),
    replaceFactorSecret: asSystem(db, REENCRYPT_ON_START, legacySecrets.replaceFactorSecret),
  },
  passkeys: {
    storeChallenge: asSystem(
      db,
      'Login options without an account; the upper limit counts every open one',
      passkeys.storeChallenge,
    ),
    consumeChallenge: asSystem(db, NO_ACCOUNT, passkeys.consumeChallenge),
    markConsumed: asSystem(db, NO_ACCOUNT, passkeys.markConsumed),
    ...bindAll(db, passkeys, ['accountCredentialIds', 'createCredential']),
    byCredentialId: asSystem(db, 'Login with a passkey: the account only follows from it', passkeys.byCredentialId),
    advanceCounter: asSystem(db, NO_ACCOUNT, passkeys.advanceCounter),
    passkeysForAccount: bound(db)(passkeys.passkeysForAccount),
    hasAny: asSystem(db, BEFORE_LOGIN, passkeys.hasAny),
    deleteAllForAccount: asSystem(db, FOREIGN_ACCOUNT, passkeys.deleteAllForAccount),
    deletePasskeyRow: bound(db)(passkeys.deletePasskeyRow),
  },
  secondFactor: {
    replaceCodes: bound(db)(secondFactor.replaceCodes),
    isActive: asSystem(db, BEFORE_LOGIN, secondFactor.readActive),
    withActiveFactor: asSystem(db, 'Admin: reads the second factor of every account', secondFactor.withActiveFactor),
    ...bindAll(db, secondFactor, ['factorStatus', 'createSecret', 'lockUnconfirmedSecret', 'activate']),
    activeSecret: asSystem(db, CODE_BEFORE_LOGIN, secondFactor.activeSecret),
    consumeStep: asSystem(db, CODE_BEFORE_LOGIN, secondFactor.consumeStep),
    consumeCode: asSystem(db, CODE_BEFORE_LOGIN, secondFactor.consumeCode),
    remove: asSystem(db, FOREIGN_ACCOUNT, secondFactor.remove),
  },
});
export type FactorsContext = Context<FactorsDependencies, ReturnType<typeof access>>;
