// Plain readings of request values without domain knowledge: ids, JSON, addresses, flags.
// The domain inputs (item numbers, colors, quantities, money) live in src/contract/input.ts.
import { failDomain } from './errorTexts';

/** The columns are integer (int4): a larger value ended as a 500 in PostgreSQL. */
export const LARGEST_ID = 2 ** 31 - 1;

/** An ID from path, body or query: digits up to `atMost`, otherwise null. */
export function idValue(value: unknown, atMost = LARGEST_ID): number | null {
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d{1,16}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n <= atMost ? n : null;
}

const ID_FIELD = /^(id|ids)$|_ids?$|[a-z]Ids?$/;

/** The first field name that is named like an ID and carries a too large or crooked number.
 * Other values (set numbers, empty values) are checked by the route itself. */
export function toLargeId(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const list = Array.isArray(v) ? v : [v];
    if (
      ID_FIELD.test(k) &&
      list.some(
        x =>
          (typeof x === 'number' || (typeof x === 'string' && /^-?\d+$/.test(x.trim()))) &&
          !(Number.isSafeInteger(Number(x)) && Math.abs(Number(x)) <= LARGEST_ID),
      )
    )
      return k;
    const deeper = toLargeId(v, depth + 1);
    if (deeper) return deeper;
  }
  return null;
}

/** null if it is none (the route then answers 400). */
export function jsonOrNull(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

export function urlOrNull(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Only a plain address: nodemailer reads `x<a@b.de>` or `a@b.de,c` as a list with
 * display names; the availability check and target throttle would then count a different string. */
export const EMAIL_RE = /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]+$/;
export function emailValid(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v) && !/\p{Cc}/u.test(v);
}

export function onceDecoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Strict: the string "false" is truthy in JavaScript. */
export function strictBool(value: unknown, field = 'Wert'): boolean {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  failDomain('invalid', 'field_not_boolean', { field });
}

/** Everything unknown is no. */
export function isYes(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== 'string') return false;
  const v = value.trim().toLowerCase();
  return v === '1' || v === 't' || v === 'true' || v === 'y' || v === 'yes';
}

/** Express delivers an array for a duplicate parameter. */
export function singleValue(value: unknown, fallback = ''): string {
  if (Array.isArray(value)) return value.length ? String(value[0]) : fallback;
  if (value === undefined || value === null) return fallback;
  return String(value);
}

/** Only OWN keys count: a value from outside like 'constructor' would otherwise
 * find an inherited member. */
export function fromTable<T>(table: Record<string, T>, key: unknown, defaultValue: T): T;
export function fromTable<T>(table: Record<string, T>, key: unknown): T | undefined;
export function fromTable<T>(table: Record<string, T>, key: unknown, defaultValue?: T): T | undefined {
  const k = singleValue(key);
  return Object.hasOwn(table, k) ? table[k] : defaultValue;
}
