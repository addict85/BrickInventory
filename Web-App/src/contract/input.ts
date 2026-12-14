// Check freely editable catalog fields before the database: that is where stored XSS began.
import { z } from 'zod';
import { failDomain, type ErrorCode, type ErrorKind } from '../infra/errorTexts';
import { isYes, strictBool } from '../infra/validate';
import { moneyInput } from './money';

/** What Rebrickable and BrickLink actually assign. */
const ITEM_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;

function numberRequired(value: unknown, field = 'part_number'): string {
  const v = String(value ?? '').trim();
  if (!v) failDomain('invalid', 'field_required', { field: field });
  if (!ITEM_NUMBER_RE.test(v)) failDomain('invalid', 'field_number_invalid', { field: field });
  return v;
}

/** Truncated instead of rejected: catalog names are long. */
function optionalText(value: unknown, maxLen = 200): string | null {
  if (value === undefined || value === null) return null;
  const v = String(value)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: filtering out control characters is the purpose of this spot.
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  return v ? v.slice(0, maxLen) : null;
}

/** Only https and a well-formed host: "javascript:…", "data:…" and
 * attribute breakouts drop out with this. */
function optionalImageUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const v = String(value).trim();
  if (v.length > 2048) failDomain('invalid', 'image_url_too_long');
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    failDomain('invalid', 'image_url_invalid');
  }
  if (u.protocol !== 'https:') failDomain('invalid', 'image_url_not_https');
  return u.toString();
}

function positiveInt(value: unknown, fallback = 1, max = 1_000_000): number {
  const n = parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, n));
}

/** No substitute value: `parseInt({a:1}) || 0` turned a broken request into
 * "quantity 0" and deleted the inventory. */
export function inventoryQuantity(value: unknown, min = 0, max = 100_000): number {
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d{1,6}$/.test(raw) || +raw < min || +raw > max) failDomain('invalid', 'value_invalid');
  return +raw;
}

/** Rebrickable's "[No Color/Any Color]". There 0 is black; a missing color
 * must therefore never become 0. */
export const NO_COLOR = 9999;

export function colorId(value: unknown): number {
  const raw = String(value ?? '').trim();
  return /^\d{1,6}$/.test(raw) ? Number(raw) : NO_COLOR;
}

/** Invalid values are discarded, not rejected. */
function optionalHex(value: unknown): string | null {
  const v = String(value ?? '')
    .trim()
    .replace(/^#/, '');
  return /^[0-9A-Fa-f]{6}$/.test(v) ? v.toUpperCase() : null;
}

/** Condition of an inventory item, an acquisition or a price: new or used. */
export type ConditionState = 'N' | 'U';

/** THE one rule for conditions from database, CSV and input: 'U' (lower case too)
 * is used, 'N' new, everything else the default. */
export function conditionOf(raw: unknown, defaultValue: ConditionState = 'N'): ConditionState {
  const v = String(raw ?? '')
    .trim()
    .toUpperCase();
  return v === 'U' || v === 'N' ? v : defaultValue;
}

/** null = not specified. */
export function optionalCondition(value: unknown): 'N' | 'U' | null {
  return value === 'N' || value === 'U' ? value : null;
}

// A billion pieces is nonsense.
export function acquisitionQuantity(value: unknown, fallback = 1): number {
  return positiveInt(value, fallback, 10_000);
}

/** Relatively changed quantity (quantity_delta): integer, |Δ| ≤ 9999; if missing, null. */
function quantitiesDelta(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^-?\d{1,4}$/.test(raw)) failDomain('invalid', 'value_invalid');
  return Number(raw);
}

/** Aggregates come as strings, and "0" is truthy in JavaScript. */
export function isSparePart(value: unknown): boolean {
  return isYes(value);
}

/** The same checks as an input schema for the API contract: the rule exists
 * once, the JSON schema only describes it, and the route gets its result. */
function asSchema<T>(check: (v: unknown) => T, json: Record<string, unknown>, mandatory: true): z.ZodType<T, unknown>;
function asSchema<T>(
  check: (v: unknown) => T,
  json: Record<string, unknown>,
  mandatory?: false,
): z.ZodType<T | undefined, unknown>;
function asSchema<T>(check: (v: unknown) => T, json: Record<string, unknown>, mandatory = false) {
  const checked = z
    .unknown()
    .meta(json)
    .transform((v, ctx): T => {
      // For the validators an object would often mean "missing" and thus the default value.
      if (v !== null && typeof v === 'object') {
        ctx.addIssue({ code: 'custom', message: 'kein einfacher Wert' });
        return z.NEVER;
      }
      try {
        return check(v);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : String(e), params: { error: e } });
        return z.NEVER;
      }
    });
  return mandatory ? checked : checked.optional();
}

/** The same parse as the route's (src/http/contractRouter.ts) for input that does not come over HTTP, such as
 * a wanted-list import: a check's own error comes out unchanged, anything else as input_invalid. */
export function parsedInput<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const first = r.error.issues[0];
  const own = (first as { params?: { error?: unknown } } | undefined)?.params?.error;
  if (own) throw own;
  if (first?.code === 'unrecognized_keys')
    return failDomain('invalid', 'field_unknown', {
      field: [...(first.path ?? []), first.keys[0] ?? ''].join('.').slice(0, 40),
    });
  return failDomain('invalid', 'input_invalid', { field: (first?.path ?? []).join('.').slice(0, 40) || '$' });
}

export const input = {
  /** An own rule with its own error code; mandatory. */
  rule: <T>(check: (v: unknown) => T, json: Record<string, unknown>) => asSchema(check, json, true),
  itemNumber: (field: string) =>
    asSchema(v => numberRequired(v, field), { type: 'string', pattern: ITEM_NUMBER_RE.source }, true),
  /** A mandatory text, trimmed: missing, empty or longer than `max` fails with the error the service raised
   * for it before, so a client sees the same status and code. A number counts as its digits. */
  requiredText: (max: number, kind: ErrorKind, code: ErrorCode, json: Record<string, unknown> = { type: 'string' }) =>
    asSchema(
      v => {
        const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
        if (!s || s.length > max) failDomain(kind, code);
        return s;
      },
      { ...json, minLength: 1, maxLength: max },
      true,
    ),
  /** Empty or null: none. Otherwise the same format as a required item number. */
  optionalItemNumber: (field: string) =>
    asSchema(v => (v == null || String(v).trim() === '' ? null : numberRequired(v, field)), {
      type: ['string', 'null'],
      pattern: `^$|${ITEM_NUMBER_RE.source}`,
    }),
  text: (max = 200) => asSchema(v => optionalText(v, max), { type: ['string', 'null'], maxLength: max }),
  imageUrl: () => asSchema(optionalImageUrl, { type: ['string', 'null'], format: 'uri', pattern: '^https:' }),
  /** Without `mandatory` the quantity may be missing or null; then it stays as it is. */
  quantity: (min = 0, max = 100_000) =>
    asSchema(v => inventoryQuantity(v, min, max), { type: ['integer', 'string'], minimum: min, maximum: max }, true),
  /** If it is missing or null, the quantity stays as it is. */
  quantityOrNothing: (min = 0, max = 100_000) =>
    asSchema(v => (v == null ? null : inventoryQuantity(v, min, max)), {
      type: ['integer', 'string', 'null'],
      minimum: min,
      maximum: max,
    }),
  pieceCount: () => asSchema(v => acquisitionQuantity(v), { type: ['integer', 'string'], minimum: 1, maximum: 10_000 }),
  color: () =>
    asSchema(colorId, { type: ['integer', 'string'], description: `if missing, ${NO_COLOR} (no color) applies` }),
  colorCode: () => asSchema(optionalHex, { type: ['string', 'null'], pattern: '^#?[0-9A-Fa-f]{6}$' }),
  /** Money (src/contract/money.ts). Described as a number; text with a dot or comma is still accepted by the
   * server (forms), it is not part of the contract. */
  money: (field: string, o: { nullable?: boolean; max?: number; oneCode?: ErrorCode } = {}) =>
    asSchema(v => moneyInput(v, field, o.max, o.oneCode), {
      ...(o.nullable === false ? { type: 'number' } : { anyOf: [{ type: 'number' }, { type: 'null' }] }),
      minimum: 0,
      maximum: o.max ?? 1_000_000,
      description: 'Amount as a number, at most four decimal places; null or empty: no amount',
    }),
  quantitiesDelta: () =>
    asSchema(quantitiesDelta, { anyOf: [{ type: 'integer', minimum: -9999, maximum: 9999 }, { type: 'null' }] }),
  condition: () => asSchema(optionalCondition, { enum: ['N', 'U', null] }),
  flag: (field: string) =>
    asSchema(
      v => strictBool(v, field),
      { type: ['boolean', 'integer', 'string'], enum: [true, false, 1, 0, 'true', 'false', '1', '0'] },
      true,
    ),
  /** May be missing; then it is no. */
  toggleOrNo: (field: string) =>
    asSchema(v => strictBool(v, field), {
      type: ['boolean', 'integer', 'string'],
      enum: [true, false, 1, 0, 'true', 'false', '1', '0'],
    }),
};
