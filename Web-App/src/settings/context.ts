/** What the services get; kept apart from area.ts so no import cycle forms. */
import type { Db } from '../../db/database';
import { asSystem, bound, type Context } from '../infra/area';
import type { Compartments } from '../infra/cache';
import * as repository from './repository/values';
import type { ThrottleServices } from '../throttle';
import type { Clock } from '../infra/clock';

export interface SettingsDependencies {
  clock: Clock;
  db: Db;
  /** Who listens for changes to global values; createSettings sets it up. */
  compartments: Compartments;
  throttle: ThrottleServices;
}

/** Mail server, registration, keys: none of these redirect an injected query (0117). */
const GLOBAL = 'global settings: only the system role writes them';

export const access = (db: Db) => ({
  repository: {
    userValue: bound(db)(repository.userValue),
    globalValue: bound(db)(repository.globalValue),
    writeUserValue: bound(db)(repository.writeUserValue),
    deleteUserValue: bound(db)(repository.deleteUserValue),
    userValues: bound(db)(repository.userValues),
    firstValueIn: bound(db)(repository.firstValueIn),
    foreignUserValue: asSystem(
      db,
      'Another account’s language or currency (mail, household, administration)',
      repository.foreignValue,
    ),
    writeForeignLanguage: asSystem(
      db,
      'Registration: the new account is not proven yet',
      repository.writeForeignLanguage,
    ),
    writeGlobalValue: asSystem(db, GLOBAL, repository.writeGlobalValue),
    writeGlobalValueAsOwner: bound(db)(repository.writeGlobalValue),
    deleteGlobalValues: asSystem(db, GLOBAL, repository.deleteGlobalValueRows),
    globalValues: bound(db)(repository.globalValues),
    replaceGlobalValue: asSystem(db, GLOBAL, repository.replaceGlobalValue),
  },
});
export type SettingsContext = Context<SettingsDependencies, ReturnType<typeof access>>;
