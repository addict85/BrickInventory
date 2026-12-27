/** Relative (`quantity_delta`) for devices that collect offline: two
 * concurrent "+1" yield +2, an absolute quantity from an old state
 * would overwrite the other access. */
import { inventoryKey } from '../../db/txLock';
import { inventoryQuantity } from '../contract/input';
import { failDomain } from '../infra/errorTexts';
import { Degradations } from '../infra/result';
import { addPurchaseOnDay } from './acquisitions';
import * as repo from './repository/manualQuantities';
import type { ManualKind } from './repository/manualQuantities';
import type { InventoryContext } from './context';

/** A manual entry only disappears via deletion, never via the quantity. */
const AT_LEAST = 1;

export type QuantityRequest = { absolute: number } | { delta: number };

/** quantity_delta wins if both come. */
export function quantityRequest(body: { quantity?: unknown; quantity_delta?: unknown }): QuantityRequest | null {
  if (body.quantity_delta !== undefined && body.quantity_delta !== null) {
    const delta = Number(body.quantity_delta);
    if (!Number.isInteger(delta) || Math.abs(delta) > 9999) failDomain('invalid', 'value_invalid');
    return { delta };
  }
  if (body.quantity !== undefined) return { absolute: inventoryQuantity(body.quantity, AT_LEAST) };
  return null;
}

const target = (w: QuantityRequest, previous: number) =>
  'absolute' in w ? w.absolute : Math.max(AT_LEAST, previous + w.delta);

/** The market price for the acquisition a quantity increase adds, or null when it does not increase.
 * Asked outside any transaction: the lookup may fall back to null, which a transaction forbids
 * (src/infra/error.ts), and it must not hold the row locks while BrickLink answers. */
export async function quantityMarketPrice(
  k: InventoryContext,
  kind: ManualKind,
  uid: number,
  key: (string | number)[],
  wish: QuantityRequest,
  marketPrice: () => Promise<number | null>,
  degradations = new Degradations(),
): Promise<number | null> {
  const upfront = await k.manualQuantities.sumEntries(kind, uid, key);
  return target(wish, upfront) > upfront ? degradations.orElse('purchase-price', marketPrice, null) : null;
}

/** Computed within the inventory lock so that web and app do not overtake each other.
 * @param price from quantityMarketPrice(), for the acquisition an increase adds
 * @returns the quantity afterwards */
export async function adjustManualQuantity(
  k: InventoryContext,
  kind: ManualKind,
  uid: number,
  key: (string | number)[],
  wish: QuantityRequest,
  condition: string,
  price: number | null,
): Promise<number> {
  const locks = [{ account: uid, key: inventoryKey(kind, key) }];
  return k.transact(
    async t => {
      const acquisitions = await repo.entriesNewestFirst(t.db, kind, uid, key);
      const previous = acquisitions.reduce((s, r) => s + r.quantity, 0);
      const expected = target(wish, previous);
      if (expected > previous) {
        await addPurchaseOnDay(t, kind, uid, key, {
          quantity: expected - previous,
          price,
          condition: condition,
          estimated: true,
        });
      }
      let rest = previous - expected;
      for (const a of acquisitions) {
        if (rest <= 0) break;
        const route = Math.min(a.quantity, rest);
        if (route >= a.quantity) await repo.removeEntry(t.db, kind, a.id, [uid]);
        else await repo.shortenEntry(t.db, kind, a.id, route, [uid]);
        rest -= route;
      }
      return expected;
    },
    { locks },
  );
}
