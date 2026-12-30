import { DESIGNS, type GlobalKey } from '../contract/globalRules';
import { CURRENCY_LIST, DEFAULT_CURRENCY, type Currency } from '../contract/currencies';
import { LANGUAGES } from '../infra/errorTexts';

/** The one table of settings: where a key lives, what it is without a row, how its text
 * becomes a value and which text may be stored. A default kept at each read site drifted
 * apart (100 here, 4000 there); a key both scopes accepted had two rules and one dead value. */
type Raw = string | null | undefined;

interface GlobalEntry<T> {
  scope: 'global';
  default: T;
  parse: (raw: Raw) => T;
}

type Parser<T> = (fallback: T) => (raw: Raw) => T;

const positive: Parser<number> = fallback => raw => {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
};
const oneOf =
  <T extends string>(values: readonly T[]): Parser<T> =>
  fallback =>
  raw =>
    (values as readonly string[]).includes(String(raw)) ? (raw as T) : fallback;
const text: Parser<string> = fallback => raw => raw ?? fallback;
/** On at exactly '1': a missing row stays off. */
const switchedOn: Parser<boolean> = () => raw => raw === '1';
const global = <T>(fallback: T, parser: Parser<T>): GlobalEntry<T> => ({
  scope: 'global',
  default: fallback,
  parse: parser(fallback),
});

/** Global keys whose readers need more than the stored text. Validation stays in GLOBAL_RULES,
 * because the contract publishes those rules in the OpenAPI document. */
const TYPED_GLOBAL = {
  price_service: global<'bricklink' | 'brickowl'>('bricklink', oneOf(['bricklink', 'brickowl'])),
  price_cache_ttl: global(24, positive),
  price_job_interval_minutes: global(60, positive),
  api_limit_rebrickable: global(25_000, positive),
  api_limit_bricklink: global(4000, positive),
  api_limit_brickset: global(100, positive),
  api_limit_brickowl: global(5000, positive),
  registration_enabled: global(false, switchedOn),
  gift_card_balance_lookup: global(false, switchedOn),
  brickinstructions_scans: global(false, switchedOn),
  default_price_condition: global<'N' | 'U'>('N', oneOf(['N', 'U'])),
  default_currency: global<Currency>(DEFAULT_CURRENCY, oneOf(CURRENCY_LIST)),
  voucher_country: global('', text),
  app_theme: global('classic', oneOf(DESIGNS)),
} satisfies Partial<Record<GlobalKey, GlobalEntry<unknown>>>;

export type TypedGlobalKey = keyof typeof TYPED_GLOBAL;
export type GlobalValue<K extends TypedGlobalKey> = ReturnType<(typeof TYPED_GLOBAL)[K]['parse']>;

export function parseGlobal<K extends TypedGlobalKey>(key: K, raw: Raw): GlobalValue<K> {
  return TYPED_GLOBAL[key].parse(raw) as GlobalValue<K>;
}

interface UserEntry {
  scope: 'user';
  /** The global key that stands in while the account has no row. */
  globalDefault?: GlobalKey;
  valid: (value: string) => boolean;
}

const user = (valid: (v: string) => boolean, globalDefault?: GlobalKey): UserEntry => ({
  scope: 'user',
  valid,
  ...(globalDefault ? { globalDefault } : {}),
});

/** What an account may store for itself. A key missing here is refused: the cache TTL was once
 * writable per account and showed as effective while every reader took the global value. */
const USER = {
  currency: user(v => (CURRENCY_LIST as readonly string[]).includes(v), 'default_currency'),
  language: user(v => (LANGUAGES as readonly string[]).includes(v)),
  user_default_condition: user(v => v === 'N' || v === 'U' || v === '', 'default_price_condition'),
  app_theme: user(v => DESIGNS.includes(v), 'app_theme'),
  remove_empty_vouchers: user(v => v === '0' || v === '1'),
  default_storage_id: user(v => /^\d{1,10}$/.test(v) && +v >= 1),
} satisfies Record<string, UserEntry>;

const isUserKey = (key: string): key is keyof typeof USER => Object.hasOwn(USER, key);

export function isValidUserValue(key: string, value: string): boolean {
  return isUserKey(key) && USER[key].valid(value);
}
