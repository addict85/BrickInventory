import { encrypt, decrypt, rekey, context } from '../infra/secret';
import { asLanguage, failDomain, fileError, type Language } from '../infra/errorTexts';
import { senderUsable } from '../infra/mailSender';
import { GLOBAL_RULES, DESIGNS, type GlobalKey } from '../contract/globalRules';
import * as repo from './repository/values';
import type { DbInterface } from '../../db/database';
import type { SettingsContext } from './context';
import { processEvent } from '../infra/event';
import { isValidUserValue, parseGlobal, type GlobalValue, type TypedGlobalKey } from './registry';

/** Stored as text; with a fallback the result is text or the fallback, never `any`. */
export async function getSetting(k: SettingsContext, userId: number, key: string): Promise<string | null | undefined>;
export async function getSetting<T>(k: SettingsContext, userId: number, key: string, fallback: T): Promise<string | T>;
export async function getSetting(
  k: SettingsContext,
  userId: number,
  key: string,
  fallback?: unknown,
): Promise<unknown> {
  return (await settingWithAccess(k.db, userId, key)) || fallback;
}

/** An account value whose installation default sits under another global key: the global
 * 'currency' would read like the administrator's own currency (0144). */
const GLOBAL_DEFAULT_KEY: Record<string, string> = { currency: 'default_currency' };

/** getSetting over a passed-in access, for areas with their own context (src/sets). */
async function settingWithAccess(
  db: DbInterface,
  userId: number,
  key: string,
  fallback?: string,
): Promise<string | null | undefined> {
  return (await settingsWithAccess(db, userId, [key]))[key] || fallback;
}

/** Own value, else the global default, for several keys in one query: a valuation reads four of them. */
async function settingsWithAccess(
  db: DbInterface,
  userId: number,
  keys: readonly string[],
): Promise<Record<string, string | null | undefined>> {
  const rows = await repo.ownAndGlobalValues(
    db,
    userId,
    keys,
    keys.map(key => GLOBAL_DEFAULT_KEY[key] ?? key),
  );
  return Object.fromEntries(keys.map((key, i) => [key, rows[i]?.own || reveal(key, rows[i]?.global)]));
}

/** Several account values with their fallbacks and typed global values, in one query. */
export async function getSettings<K extends string, G extends TypedGlobalKey = never>(
  k: SettingsContext,
  userId: number,
  fallbacks: Record<K, string>,
  globals: readonly G[] = [],
): Promise<{ user: Record<K, string>; global: { [P in G]: GlobalValue<P> } }> {
  const keys = Object.keys(fallbacks) as K[];
  const rows = await repo.ownAndGlobalValues(
    k.db,
    userId,
    [...keys, ...globals.map(() => null)],
    [...keys.map(key => GLOBAL_DEFAULT_KEY[key] ?? key), ...globals],
  );
  const user = Object.fromEntries(
    keys.map((key, i) => [key, rows[i]?.own || reveal(key, rows[i]?.global) || fallbacks[key]]),
  ) as Record<K, string>;
  const global = Object.fromEntries(
    globals.map((key, i) => [key, parseGlobal(key, reveal(key, rows[keys.length + i]?.global) ?? null)]),
  ) as { [P in G]: GlobalValue<P> };
  return { user, global };
}

/** Secret values sit encrypted (src/infra/secret.ts). */
function reveal(key: string, value: string | null | undefined): string | null | undefined {
  return SECRET_KEYS.has(key) ? decrypt(value, globalContext(key)) : value;
}

/** The name in the context: an SMTP password copied into an API key's row stays unreadable. */
const globalContext = (key: string) => context('global_settings.value', key);

export async function getGlobalSetting(k: SettingsContext, key: string): Promise<string | null>;
export async function getGlobalSetting<T>(k: SettingsContext, key: string, fallback: T): Promise<string | T>;
// The fallback applies to "not set", not to "not readable": otherwise a database error
// would look like a missing key or a default value.
export async function getGlobalSetting(k: SettingsContext, key: string, fallback: unknown = null): Promise<unknown> {
  return reveal(key, await k.repository.globalValue(key)) ?? fallback;
}

export { DESIGNS, isValidUserValue };

/** Switches are stored as '1'/'0'; the app sends JSON booleans, which the contract turns into text. */
const SWITCHES = new Set(['remove_empty_vouchers']);
const switchValue = (v: string) => (v === 'true' ? '1' : v === 'false' ? '0' : v);

/** Validates against the registry and writes; currency applies per household and therefore only
 * goes through setUserSetting (userSetting.ts). */
export async function writeUserSetting(k: SettingsContext, userId: number, key: string, value: unknown): Promise<void> {
  const raw = String(value).trim();
  const v = SWITCHES.has(key) ? switchValue(raw) : raw;
  if (key === 'currency') throw new Error('Currency only via setUserSetting');
  if (!isValidUserValue(key, v)) failDomain('invalid', 'value_invalid');
  await k.repository.writeUserValue(userId, key, v);
}

/** The language of an account the request does not carry (registration), validated like the own value. */
export async function setForeignLanguage(k: SettingsContext, userId: number, value: unknown): Promise<void> {
  const v = String(value).trim();
  if (!isValidUserValue('language', v)) failDomain('invalid', 'value_invalid');
  await k.repository.writeForeignLanguage(userId, v);
}

/** The language of what an account reads without a request of its own (mails, job reports). One that chose none reads
 * the installation's fallback (migration 0321: German on installations from before it), else English. */
export async function accountLanguage(k: SettingsContext, uid: number): Promise<Language> {
  return orFallback(k, await k.repository.userValue(uid, 'language'));
}

/** The same for an account that is not the request's, in the system frame (row-level security). */
export async function foreignAccountLanguage(k: SettingsContext, uid: number): Promise<Language> {
  return orFallback(k, await k.repository.foreignUserValue(uid, 'language'));
}

const orFallback = async (k: SettingsContext, own: string | null): Promise<Language> =>
  asLanguage(own ?? (await k.repository.globalValue('fallback_language')));

/** A global value as its type, with the registry's default for a missing or unreadable row. */
export async function globalSetting<K extends TypedGlobalKey>(k: SettingsContext, key: K): Promise<GlobalValue<K>> {
  return parseGlobal(key, await getGlobalSetting(k, key));
}

/** Own value → global default → 'N'; one place instead of three versions. */
export async function userDefaultCondition(k: SettingsContext, userId: number): Promise<'N' | 'U'> {
  const own = await k.repository.userValue(userId, 'user_default_condition');
  if (own === 'N' || own === 'U') return own;
  return globalDefaultCondition(k);
}

/** Input → stock → default; one place, so a used part never gets the new price.
 * @param input Anything other than 'N'/'U' counts as nothing. */
export async function conditionForPrice(
  k: SettingsContext,
  input: unknown,
  previous: string | null | undefined,
  userId: number,
): Promise<string> {
  if (input === 'N' || input === 'U') return input;
  if (previous) return previous;
  return userDefaultCondition(k, userId);
}

export async function globalDefaultCondition(k: SettingsContext): Promise<'N' | 'U'> {
  return globalSetting(k, 'default_price_condition');
}

const ruleFor = (key: string) => (Object.hasOwn(GLOBAL_RULES, key) ? GLOBAL_RULES[key as GlobalKey] : undefined);

export function isValidGlobalValue(key: string, value: unknown): boolean {
  return ruleFor(key)?.safeParse(value).success ?? false;
}

/** Over NOTIFY: the job process and every other web process also write global values. */
const globalChange = (k: SettingsContext) =>
  k.compartments.slot('globalChange', () => processEvent('globalChange', 'globale_einstellung'));
/** For caches computed from global values: they clear themselves instead of every
 * write site having to know about them. */
export function onGlobalChange(k: SettingsContext, fn: () => void): () => void {
  return globalChange(k).listen(fn);
}

/** From now on, a change in another process also clears the caches here. */
export function listenForGlobalChanges(k: SettingsContext): () => void {
  return globalChange(k).connect(k.db.notification);
}

/** The value as text, or the reason its rule names. */
export function checkedGlobalValue(key: string, value: unknown): string {
  const r = ruleFor(key)?.safeParse(value);
  if (r?.success) return r.data;
  throw (
    (r?.error.issues[0] as { params?: { error?: unknown } } | undefined)?.params?.error ??
    fileError('invalid', 'value_invalid')
  );
}

/** THE ONE write site; every key needs a rule in GLOBAL_RULES. */
export async function setGlobalSetting(k: SettingsContext, key: string, value: unknown) {
  const text = checkedGlobalValue(key, value);
  await k.repository.writeGlobalValue(key, SECRET_KEYS.has(key) ? encrypt(text, globalContext(key)) : text);
  await notifyGlobalChange(k);
}

/** Also after a transaction COMMITs: a cache that read in between would keep the old value. */
export async function notifyGlobalChange(k: SettingsContext): Promise<void> {
  await globalChange(k).report(k.db.notification);
}

/** Stored key, read by the trigger acquisition_day(): values already in the database keep their German names. */
const ENTRY_TIME_ZONE_KEY = 'erfassung_zeitzone';

/** The trigger acquisition_day() reads the zone from the table, so every connection computes the same
 * day. The migration role owns the table but runs before the grants exist; the runtime role may only
 * read it (0117), so it writes through the system role, and only when the value differs. */
export async function syncEntryTimeZone(k: SettingsContext, zone: string): Promise<void> {
  if ((await k.repository.globalValue(ENTRY_TIME_ZONE_KEY)) === zone) return;
  if (await k.db.changeMaySchema()) await k.repository.writeGlobalValueAsOwner(ENTRY_TIME_ZONE_KEY, zone);
  else await k.repository.writeGlobalValue(ENTRY_TIME_ZONE_KEY, zone);
}

/** Open only at exactly '1'; a missing row stays closed. */
export async function registrationOpen(k: SettingsContext): Promise<boolean> {
  return globalSetting(k, 'registration_enabled');
}

/** `AND value = $3`: if another process has since written the row again, it stays as it is. */
// compat: secrets-v1-upgrade
export async function reencryptLegacyGlobalValues(k: SettingsContext): Promise<number> {
  let n = 0;
  for (const row of await k.repository.globalValues([...SECRET_KEYS])) {
    const fresh = rekey(row.value, globalContext(row.key));
    if (fresh && (await k.repository.replaceGlobalValue(row.key, row.value, fresh))) n++;
  }
  return n;
}

/** "Missing" is different from "empty". */
export async function deleteGlobalValues(k: SettingsContext, ...keys: string[]) {
  if (keys.length === 0) return;
  await k.repository.deleteGlobalValues(keys);
}

// READING settings — one version for both front ends, so the apps behave alike.

/** Never delivered in plain text. */
export const SECRET_KEYS = new Set([
  'bricklink_consumer_key',
  'bricklink_consumer_secret',
  'bricklink_token',
  'bricklink_token_secret',
  'brickset_api_key',
  'brickowl_api_key',
  'rebrickable_api_key',
  'smtp_pass',
]);

/** Not a secret, but the administrator's business: mail server and account reveal
 * where the reset mails go. */
const ADMIN_ONLY = /^smtp_/;

/** Does not occur in real keys. */
const MASK_CHAR = '•';

/** Not a single character of the value travels along: even the last four would narrow
 * guessing and reveal whether two installations share one. */
function secretMask(value: string | null | undefined) {
  return String(value ?? '') ? MASK_CHAR.repeat(12) : '';
}

export function isMasked(value: unknown) {
  return typeof value === 'string' && value.includes(MASK_CHAR);
}

/** Non-administrators don't see the keys, administrators see them masked. */
function globalValuesForView(global: Record<string, unknown>, isAdmin: boolean) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(global)) {
    if (SECRET_KEYS.has(k)) {
      if (isAdmin) out[k] = secretMask(v as string | null | undefined);
      continue;
    }
    if (!isAdmin && ADMIN_ONLY.test(k)) continue;
    out[k] = v;
  }
  // A sender stored before saving checked it: the page says why no mail goes out.
  if (isAdmin && !senderUsable(String(global.smtp_from ?? ''))) out.smtp_from_unusable = '1';
  return out;
}

export async function userSettings(k: SettingsContext, userId: number) {
  return Object.fromEntries((await k.repository.userValues(userId)).map(r => [r.key, r.value]));
}

export async function readSettings(
  k: SettingsContext,
  userId: number,
  isAdmin: boolean,
): Promise<Record<string, unknown>> {
  const raw = Object.fromEntries((await k.repository.globalValues()).map(r => [r.key, reveal(r.key, r.value)]));
  // The effective currency: both front ends would otherwise each guess a default of their own.
  const currency = parseGlobal('default_currency', raw.default_currency as string | undefined);
  return { ...globalValuesForView(raw, !!isAdmin), currency, ...(await userSettings(k, userId)) };
}

/** Without secrets: the file is passed on; keys are re-entered when restoring. */
export async function globalValuesWithoutSecrets(k: SettingsContext): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const r of await k.repository.globalValues()) if (!SECRET_KEYS.has(r.key)) out[r.key] = r.value;
  return out;
}

// ── Theme per account ────────────────────────────────────────────────────────
// Without its own row, the administrator's default applies — so everyone who
// has not chosen one follows a change.
export async function themeFor(
  k: SettingsContext,
  userId?: number | null,
): Promise<{ theme: string; preset: string; own: string | null }> {
  const preset = await globalSetting(k, 'app_theme');
  const u = userId ? await k.repository.userValue(userId, 'app_theme') : null;
  const own = u && DESIGNS.includes(u) ? u : null;
  return { theme: own ?? preset, preset, own };
}
