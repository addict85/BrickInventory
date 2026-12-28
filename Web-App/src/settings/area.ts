import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as settings from './settings';
import * as userSetting from './userSetting';
import { access, type SettingsDependencies, type SettingsContext } from './context';
import type { TypedGlobalKey } from './registry';

export type { SettingsDependencies, SettingsContext } from './context';

export function createSettings(a: Omit<SettingsDependencies, 'compartments'>, inspect?: Inspect<SettingsContext>) {
  return buildArea(
    { ...a, compartments: new Compartments() },
    access,
    (k: SettingsContext) => ({
      ...bindAll(k, settings, ['userDefaultCondition', 'globalDefaultCondition']),
      setGlobalValue: bound(k)(settings.setGlobalSetting),
      ...bindAll(k, settings, [
        'syncEntryTimeZone',
        'reencryptLegacyGlobalValues',
        'deleteGlobalValues',
        'userSettings',
      ]),
      ...bindAll(k, userSetting),
      valueInView: (uids: number[], key: string) => k.repository.firstValueIn(uids, key),
      foreignUserValue: (uid: number, key: 'language' | 'currency') => k.repository.foreignUserValue(uid, key),
      ...bindAll(k, settings, [
        'accountLanguage',
        'foreignAccountLanguage',
        'setForeignLanguage',
        'readSettings',
        'globalValuesWithoutSecrets',
        'themeFor',
        'registrationOpen',
        'conditionForPrice',
        'onGlobalChange',
        'notifyGlobalChange',
        'listenForGlobalChanges',
      ]),
      // Overload: mit() would only see the last signature.
      userValue: (<T>(uid: number, key: string, fallback?: T) => settings.getSetting(k, uid, key, fallback)) as {
        (uid: number, key: string): Promise<string | null | undefined>;
        <T>(uid: number, key: string, fallback: T): Promise<string | T>;
      },
      userValues: <K extends string, G extends TypedGlobalKey = never>(
        uid: number,
        fallbacks: Record<K, string>,
        globals: readonly G[] = [],
      ) => settings.getSettings(k, uid, fallbacks, globals),
      // Explicit: bound() would erase the key's type parameter.
      globalSetting: <K extends TypedGlobalKey>(key: K) => settings.globalSetting(k, key),
      globalValue: (<T>(key: string, fallback?: T) => settings.getGlobalSetting(k, key, fallback)) as {
        (key: string): Promise<string | null>;
        <T>(key: string, fallback: T): Promise<string | T>;
      },
    }),
    inspect,
  );
}

export type SettingsServices = ReturnType<typeof createSettings>;
