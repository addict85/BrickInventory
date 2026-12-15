/** In ten-thousandths (NUMERIC(12,4)), rounded only at the end: 120.3333 × 2
 * stays 240.67; toFixed() on the other hand rounds 1.005 to 1.00. */

import { failDomain, type ErrorCode } from '../infra/errorTexts';

/** null means "unknown", not 0. */
export type TenThousandths = number;

const FACTOR = 10_000;

export function inTenThousandths(amount: unknown): TenThousandths | null {
  if (amount === null || amount === undefined || amount === '') return null;
  const n = typeof amount === 'number' ? amount : Number(String(amount).replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * FACTOR) : null;
}

/** Dot or comma, at most four decimal places, no thousands separator:
 * "1,5" and "1.5" are the same, "1.234,5" is ambiguous and is rejected. */
const MONEY_TEXT = /^\s*-?\d{1,12}(?:[.,]\d{1,4})?\s*$/;

/** THE one reading of a money input (contract: input.money).
 * @returns null for "no amount" (missing, null, empty), otherwise the amount to four places */
export function moneyInput(v: unknown, field: string, max = 1_000_000, oneCode?: ErrorCode): number | null {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n =
    typeof v === 'number' ? v : typeof v === 'string' && MONEY_TEXT.test(v) ? Number(v.trim().replace(',', '.')) : NaN;
  // An own code (vouchers) applies to every rejection; the apps know it there.
  if (!Number.isFinite(n)) failDomain('invalid', oneCode ?? 'amount_invalid');
  if (n < 0) failDomain('invalid', oneCode ?? 'field_negative', { field });
  if (n > max) failDomain('invalid', oneCode ?? 'field_too_high', { field });
  return Math.round(n * FACTOR) / FACTOR;
}

/** Half cents away from zero. */
export function toCents(amount: TenThousandths): number {
  const cents = Math.sign(amount) * Math.round(Math.abs(amount) / 100);
  return cents / 100 || 0;
}

/** The unit price is not rounded beforehand. */
export function rowValue(unitPrice: unknown, quantity: number): number | null {
  const exact = inTenThousandths(unitPrice);
  return exact === null ? null : toCents(exact * quantity);
}

/** A gain tile's amount, market minus purchase price, so that no client subtracts money; null without either. */
export function marketMinusPurchase(market: unknown, purchase: unknown): number | null {
  const m = inTenThousandths(market);
  const p = inTenThousandths(purchase);
  return m === null || p === null ? null : toCents(m - p);
}

/** Rows without a price do not count. */
export function sumFrom(rows: Iterable<{ price: unknown; quantity: number }>): number {
  let total = 0;
  for (const r of rows) {
    const p = inTenThousandths(r.price);
    if (p !== null) total += p * r.quantity;
  }
  return toCents(total);
}

export function asText(amount: unknown): string | null {
  const exact = inTenThousandths(amount);
  return exact === null ? null : toCents(exact).toFixed(2);
}
