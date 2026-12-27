/** What the services get; separate from area.ts so no import cycle forms. */
import type { AddressConfig, HttpConfig, RuntimeConfig, TlsConfig } from '../infra/config';
import type { Database } from '../../db/database';
import type { Context } from '../infra/area';
import type { Compartments } from '../infra/cache';
import type { SettingsServices } from '../settings';
import type { AccountServices } from '../account';
import type { MailServices } from '../mail';
import type { Clock } from '../infra/clock';

export interface ProfileDependencies {
  config: Readonly<RuntimeConfig & AddressConfig & HttpConfig & TlsConfig>;
  db: Database;
  clock: Clock;
  compartments: Compartments;
  settings: SettingsServices;
  account: AccountServices;
  mail: MailServices;
}

/** The profile has no tables of its own: it reads and writes through account and settings. */
export const access = (_db: Database) => ({});
export type ProfileContext = Context<ProfileDependencies, ReturnType<typeof access>>;
