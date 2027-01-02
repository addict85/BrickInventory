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

/** What the newest purchase holds and a client may send along with a new quantity. */
export type CarriedField = 'unit_price' | 'condition';
const CARRIED: readonly CarriedField[] = ['unit_price', 'condition'];

/** Whether the edit changes the quantity. A step of 0 or the quantity as it stands changes nothing: that is how
 * the apps send an edit of the price alone. */
export const changesQuantity = (edit: { quantity?: unknown; quantity_delta?: unknown }, now: number): boolean =>
  edit.quantity_delta != null
    ? Number(edit.quantity_delta) !== 0
    : edit.quantity != null && Number(edit.quantity) !== now;

/** With a new quantity the apps send the price and condition they show along, an average over all purchases.
 * Written, they would replace those of a purchase the user never touched, so they are not; the answer names them. */
export async function withoutCarriedFields(
  k: InventoryContext,
  kind: ManualKind,
  uid: number,
  key: (string | number)[],
  edit: Record<string, unknown>,
): Promise<{ edit: Record<string, unknown>; ignored: { ignored?: CarriedField[] } }> {
  if (!CARRIED.some(f => edit[f] !== undefined)) return { edit, ignored: {} };
  if (!changesQuantity(edit, await k.manualQuantities.sumEntries(kind, uid, key))) return { edit, ignored: {} };
  const { unit_price: _price, condition: _condition, ...rest } = edit;
  const ignored = CARRIED.filter(f => edit[f] != null);
  return { edit: rest, ignored: ignored.length ? { ignored } : {} };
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
        const taken = Math.min(a.quantity, rest);
        if (taken >= a.quantity) await repo.removeEntry(t.db, kind, a.id, [uid]);
        else await repo.shortenEntry(t.db, kind, a.id, taken, [uid]);
        rest -= taken;
      }
      return expected;
    },
    { locks },
  );
}
