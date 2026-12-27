/** Exactly ONE row per day, element, condition, price and currency: identical
 * purchases of one day are added up. */
import { priceColumn, keyColumns } from './readPort';
import * as repo from './repository/purchaseAcquisitions';
import { conditionOf } from '../contract/input';
import { inTenThousandths, toCents } from '../contract/money';
import type { InventoryContext } from './context';

export type AcquisitionKind = 'set' | 'part' | 'fig';

export interface AcquisitionInput {
  quantity: number;
  /** null = not captured. */
  price?: number | null;
  condition?: string | null;
  /** If missing, today counts. */
  createdAt?: string | null;
  /** An inserted market price, not a paid amount. */
  estimated?: boolean;
  /** If missing, the database sets the account's. */
  currency?: string | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};

/** @param keyValues key values in the order of SHAPES[kind].keys
 * @returns { merged } — true if an existing row was topped up; { id } the row booked into */
export async function addPurchaseOnDay(
  k: InventoryContext,
  kind: AcquisitionKind,
  userId: number,
  keyValues: (string | number)[],
  input: AcquisitionInput,
): Promise<{ merged: boolean; id: number | null }> {
  const qty = Math.max(1, parseInt(String(input.quantity), 10) || 1);
  const price = num(input.price);
  const cond = conditionOf(input.condition);
  const estimated = price != null && !!input.estimated;

  // One statement instead of read-compute-write: concurrent acquisitions
  // add up. Merged only with the same price, origin and currency.
  return repo.addEntryAdd(k.db, kind, userId, keyValues, {
    quantity: qty,
    price: price,
    condition: cond,
    estimated,
    currency: input.currency ?? null,
    addedAt: input.createdAt || null,
  });
}

/** So that an edit does not fail on the unique daily index.
 * @param condition the condition the row has AFTER the edit
 * @returns the colliding id, or null */
export async function purchaseOnSameDay(
  k: InventoryContext,
  kind: AcquisitionKind,
  userId: number,
  keyValues: unknown[],
  day: string,
  excludeId: number | null,
  condition: string | null = null,
  features: { price?: unknown; estimated?: boolean; currency?: string | null } = {},
): Promise<number | null> {
  const cond = conditionOf(condition);
  return repo.entryOnSameDay(k.db, kind, userId, keyValues, day, excludeId ?? -1, {
    condition: cond,
    price: num(features.price),
    estimated: !!features.estimated,
    currency: features.currency ?? null,
  });
}

/** Sum and per-piece average in ten-thousandths, so that no client adds or divides money.
 * The average weighs by quantity over the priced rows only: an unpriced purchase is unknown, not free. */
export function acquisitionTotals(rows: { quantity?: unknown; purchase_price?: unknown; unit_price?: unknown }[]): {
  quantity: number;
  amount: number | null;
  average_price: number | null;
  priced_rows: number;
} {
  let quantity = 0,
    amountZ = 0,
    pricedPieces = 0,
    priced = 0;
  for (const r of rows || []) {
    const n = Number(r?.quantity) || 0;
    quantity += n;
    // purchase_price or unit_price per table — the fallback rule ONCE instead of
    // in every client.
    const price = inTenThousandths(r?.purchase_price ?? r?.unit_price);
    if (price !== null) {
      amountZ += price * n;
      pricedPieces += n;
      priced++;
    }
  }
  return {
    quantity,
    amount: priced ? toCents(amountZ) : null,
    average_price: pricedPieces ? Math.round(amountZ / pricedPieces) / 10_000 : null,
    priced_rows: priced,
  };
}

type WithPrice = {
  quantity?: unknown;
  purchase_price?: unknown;
  unit_price?: unknown;
  currency?: string | null | undefined;
  created_at?: unknown;
};

/** Sum in the viewer's currency, at the rate of the purchase day as in the finances: otherwise
 * 3 × 260.66 USD would show up as euros. Without a rate the row counts in `ohne_kurs`, not in the sum. */
export async function acquisitionsInAccountCurrency<T extends WithPrice>(
  k: InventoryContext,
  rows: T[],
  viewer: number,
) {
  const prices = rows.map(r => {
    const raw = r.purchase_price ?? r.unit_price;
    return raw === null || raw === undefined ? null : Number(raw);
  });
  const days = rows.map(r => {
    const d = r.created_at ? new Date(String(r.created_at)) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  });
  const converted = await k.purchaseAcquisitions.inCurrencyOfAccount(
    viewer,
    prices,
    rows.map(r => r.currency ?? null),
    days,
  );
  const acquisitions = rows.map((r, i) => ({ ...r, account_price: converted.amounts[i] ?? null }));
  return {
    acquisitions,
    totals: {
      ...acquisitionTotals(acquisitions.map(a => ({ quantity: a.quantity, purchase_price: a.account_price }))),
      currency: converted.currency,
      without_rate: acquisitions.filter((a, i) => prices[i] != null && a.account_price == null).length,
    },
  };
}

/** If an identical row already exists on the same day, the quantity moves there
 * instead of failing on the unique index.
 * @returns true if something was changed */
export async function setEstimatedPrice(
  kx: InventoryContext,
  kind: AcquisitionKind,
  id: number,
  price: number,
): Promise<boolean> {
  return kx.transact(
    async t => {
      const row = await repo.lockEntry(t.db, kind, id);
      if (!row || row[priceColumn(kind)] != null) return false;
      const keys = keyColumns(kind).map(s => row[s]);
      const target = await purchaseOnSameDay(t, kind, row.user_id, keys, row.purchase_day, id, row.condition, {
        price,
        estimated: true,
        currency: row.currency,
      });
      if (target) await repo.putEntryTogether(t.db, kind, id, target, row.quantity, [row.user_id]);
      else await repo.setPriceEstimated(t.db, kind, id, price, [row.user_id]);
      return true;
    },
    { repeatAtConflict: true },
  ); // locks the row, then the target row: two amendments can cross
}
