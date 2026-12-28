/** SQL, Rebrickable and jobs only live here and below, so that the routes only know request and response. */
import { deleteSetRows } from './delete';
import { csvChunks, csvText } from '../contract/csvFormat';
import { amountForCsv } from '../contract/csvValues';
import { readTogether } from '../infra/area';
import { bookEntry } from './addSet';
import { failDomain } from '../infra/errorTexts';
import { inventoryQuantity, conditionOf } from '../contract/input';
import * as repo from './repository/sets';
import type { Input } from '../contract';
import { attempt, valueOr, Degradations } from '../infra/result';
import { normalizeLocation } from '../inventory';
import { normalizeSetNumber } from '../contract/setNumber';
import * as detailRepo from './repository/setDetail';
import { missingAsText } from './missing';
import type { SetsContext } from './context';
import { DEFAULT_CURRENCY } from '../contract/currencies';

/** Create, change and output sets — one implementation for web and app, so that
 * both follow the same rules for quantity, purchase price and scope. */

/** Order price cache → BrickLink → history; if everything stays empty,
 * src/inventory/purchasePriceBackfill.ts fills it in later. */
async function priceForNewEntry(k: SetsContext, userId: number, setNumber: string) {
  // Via the scope: with a bare ID the main account would not find the sub-account's set.
  const scope = valueOr(await attempt('sets:purchase-price-view', k.household.scopeIds(userId)), [userId]);
  const cond = await k.finances.setState(scope, setNumber);
  // The ACCOUNT's currency: the price is looked up and stored in it.
  const currency = String(await k.settings.userValue(userId, 'currency', DEFAULT_CURRENCY));
  const cached = valueOr(
    await attempt('set-service:cached', k.finances.marketPriceFromCache(setNumber, currency, cond)),
    null,
  );
  let pp = cached?.market_price || null;
  if (!pp)
    pp = valueOr(
      await attempt('set-service:current-market-price', k.finances.currentMarketPrice(setNumber, userId, cond)),
      null,
    );
  if (!pp) {
    // The history fills the gap when cache and BrickLink quota come up empty during CSV import; otherwise
    // the acquisition would be created without a purchase price.
    const hist = valueOr(
      await attempt('set-service:hist', k.finances.marketPriceFromHistory(setNumber, currency, cond)),
      null,
    );
    pp = hist?.market_price || null;
  }
  return { price: pp, condition: cond, estimated: pp != null, currency };
}

type PricePlan = { price: number | null; condition: string; estimated?: boolean; currency?: string };

const NO_PRICE: PricePlan = { price: null, condition: 'N' };

/** @param plan the price of an added purchase, fetched before the transaction: that is a network call */
async function alignEntriesToQuantity(
  k: SetsContext,
  userId: number,
  setNumber: string,
  newTotalQty: number,
  plan: PricePlan,
) {
  // No catch: with an empty list after a read error the adjustment would book the whole quantity anew.
  const rows: { id: number; quantity: number; created_at: Date }[] = await repo.setEntriesNewestFirst(
    k.db,
    userId,
    setNumber,
  );
  const current = rows.reduce((sum: number, r: { quantity?: number | null }) => sum + (r.quantity || 0), 0);
  const delta = newTotalQty - current;
  if (delta < 0) return dropNewest(k, userId, rows, -delta);
  // Topping up or a new daily row is decided by addPurchaseOnDay(), so that the rule exists only once.
  if (delta > 0)
    await bookEntry(k, {
      account: userId,
      setNumber,
      quantity: delta,
      purchasePrice: plan.price,
      condition: plan.condition,
      estimated: !!plan.estimated,
      currency: plan.currency ?? null,
    });
  return [];
}

/** Takes the surplus off the newest entries first; @returns what was taken, for the undo. */
async function dropNewest(k: SetsContext, userId: number, rows: { id: number; quantity: number }[], surplus: number) {
  let rest = surplus;
  const dropped: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (rest === 0) break;
    const take = Math.min(r.quantity, rest);
    const row = await repo.setEntryAsJson(k.db, r.id);
    if (row) dropped.push({ ...row, quantity: take });
    if (take >= r.quantity) await k.inventory.acquisition.remove('set', r.id, userId);
    else await k.inventory.acquisition.change('set', r.id, [userId], { quantity: r.quantity - take });
    rest -= take;
  }
  return dropped;
}

/** What a reduction removed, in the shape of the response: the UI names the purchase in the undo toast. */
function droppedResponse(rows: Record<string, unknown>[]) {
  return rows.map(row => ({
    id: Number(row.id),
    quantity: Number(row.quantity),
    purchase_price: row.purchase_price == null ? null : Number(row.purchase_price),
    currency: row.currency == null ? null : String(row.currency),
    price_estimated: !!row.price_estimated,
    condition: String(row.condition ?? 'N'),
    date: row.day == null ? null : String(row.day),
  }));
}

type SetChange = Input<'PUT /api/v2/sets/:setNumber'>;

/** Relative, so that two concurrent "+1" yield two instead of overwriting each other. In the household
 * every quantity belongs to one account; without a value to the own one. A foreign one only in the write scope. */
async function changeSetQuantity(
  k: SetsContext,
  uid: number,
  sn: string,
  body: SetChange,
  wids: number[],
  degradations: Degradations,
): Promise<{ trash: number | null; dropped: ReturnType<typeof droppedResponse> }> {
  let trash: number | null = null;
  let dropped: ReturnType<typeof droppedResponse> = [];
  const hasDelta = body.quantity_delta !== undefined && body.quantity_delta !== null;
  const delta = hasDelta ? Number(body.quantity_delta) : null;
  if (delta !== null && (!Number.isInteger(delta) || Math.abs(delta) > 9999)) failDomain('invalid', 'value_invalid');
  const target = body.owner_user_id == null ? uid : Number(body.owner_user_id);
  if (!wids.includes(target)) failDomain('forbidden', 'no_write_access');
  const desiredTotal = delta === null ? inventoryQuantity(body.quantity) : null;
  const readField = await k.household.scopeIds(uid);
  // The household is displayed, only the target account is changed.
  const ownTargetOf = async (s: SetsContext) => {
    const totalBefore = await repo.setQuantity(s.db, 'scope', readField, sn);
    const ownBefore = await repo.setQuantity(s.db, 'one', target, sn);
    // Capped at 0: I cannot take away copies of another account.
    const change = delta ?? Number(desiredTotal) - totalBefore;
    return { ownBefore, ownTarget: Math.max(0, ownBefore + change) };
  };
  // The market price is fetched BEFORE the lock (network call); what counts is the calculation within the lock.
  const upfront = await ownTargetOf(k);
  const plan: PricePlan =
    upfront.ownTarget > upfront.ownBefore
      ? await degradations.orElse('purchase-price', priceForNewEntry(k, target, sn), NO_PRICE)
      : NO_PRICE;
  await k.transact(
    async t => {
      const { ownBefore, ownTarget } = await ownTargetOf(t);
      if (ownTarget === ownBefore) return;
      // If the set so far only belonged to another account, the adjustment would otherwise come to nothing.
      if (ownBefore === 0 && ownTarget > 0) await t.inventory.createSet(target, sn);
      // Quantity 0 goes through the trash, so that a typo can be undone.
      if (ownTarget === 0) {
        dropped = droppedResponse(await repo.setEntriesAsJson(t.db, target, sn));
        trash = await t.inventoryTrash.putInTrash('set', target, sn);
        await deleteSetRows(t, [target], sn);
      } else {
        // Individual purchases go through the trash too: otherwise a purchase price would vanish without a way back.
        const removed = await alignEntriesToQuantity(t, target, sn, ownTarget, plan);
        dropped = droppedResponse(removed);
        trash = await t.inventoryTrash.putPurchasesInTrash(target, sn, removed);
      }
    },
    { locks: [{ account: target, key: sn }] },
  );
  return { trash, dropped };
}

/** Price and condition of the LAST acquisition, because the detail dialog edits exactly that one. A cleared
 * price becomes the market price in the condition the acquisition has afterwards; no catch, or a used set
 * would get the price of a new one after a read error. Both in one step: half an edit must not remain. */
async function changeNewestPurchase(k: SetsContext, ownerId: number, sn: string, body: SetChange) {
  // null means "not set", not 'N'.
  const condition = body.condition == null ? null : conditionOf(body.condition);
  let price = body.purchase_price;
  if (price === null) {
    const priced = condition ?? (await repo.stateNewestSetEntry(k.db, ownerId, sn))?.condition ?? null;
    // Before the transaction: a network call.
    price = await k.finances.currentMarketPrice(sn, ownerId, priced);
  }
  await k.transact(
    async t => {
      if (price !== undefined) await t.inventory.setNewest('set', 'price', price, ownerId, [sn]);
      if (condition !== null) await t.inventory.setNewest('set', 'condition', condition, ownerId, [sn]);
    },
    { locks: [{ account: ownerId, key: sn }] },
  );
}

/** With a quantity the apps send the price and condition they show along. Applied, they would overwrite the
 * market price of the acquisition just added, so they are not; the response names them. */
const NOT_WITH_QUANTITY = ['purchase_price', 'condition'] as const;

export async function changeSet(k: SetsContext, uid: number, sn: string, body: SetChange) {
  // WRITE scope instead of the own ID, otherwise a set of the sub-account would find no row.
  const _wids = await k.household.writeScope(uid);
  // The OWN row wins, otherwise the table order would decide.
  const existing = await repo.setRowInWriteScope(k.db, _wids, sn, uid);
  if (!existing) failDomain('not_found', 'set_not_found');
  // From here on the OWNER counts, otherwise acquisitions would arise in the wrong account.
  const ownerId = parseInt(String(existing.user_id), 10);

  const hasQuantity =
    (body.quantity_delta !== undefined && body.quantity_delta !== null) ||
    (body.quantity !== undefined && body.quantity !== null);
  // A market price that did not come, or a quantity that could not be read back, is listed in `degraded`.
  const degradations = new Degradations();
  const { trash, dropped } = hasQuantity
    ? await changeSetQuantity(k, uid, sn, body, _wids, degradations)
    : { trash: null, dropped: [] };
  if (!hasQuantity) await changeNewestPurchase(k, ownerId, sn, body);
  const ignored = hasQuantity ? NOT_WITH_QUANTITY.filter(field => body[field] != null) : [];
  // Writing is already done; if only reading back fails, the response says "unknown" instead of 0.
  const after = await degradations.orElse(
    'quantity',
    async () => (await repo.setQuantity(k.db, 'scope', await k.household.scopeIds(uid), sn)) ?? 0,
    null,
  );
  return {
    quantity: after,
    ...(trash ? { trash } : {}),
    ...(dropped.length ? { dropped } : {}),
    ...(ignored.length ? { ignored } : {}),
    ...degradations.detail(),
  };
}

/** The sets CSV in chunks, read through a cursor: the caller holds the transaction (the data export). */
export async function* setsCsvChunks(k: SetsContext, uid: number) {
  const missing = await k.inventory.missingParts.missingOfAccount(uid);
  yield* csvChunks(
    ['set_number', 'quantity', 'purchase_price', 'condition', 'acquired_at', 'missing_parts'],
    repo.setsCsvBatches(k.db, uid),
    r => ({
      ...r,
      purchase_price: amountForCsv(r.purchase_price),
      missing_parts: r.first_line ? missingAsText(missing.get(String(r.set_number)) ?? []) : '',
    }),
  );
}

/** The same file whole, for a single download. */
export function setsAsCsv(k: SetsContext, uid: number) {
  return readTogether(k, async t => csvText(setsCsvChunks(t, uid)));
}

export async function rebrickableList(k: SetsContext, uid: number) {
  const sets = await detailRepo.setsWithQuantity(k.db, uid);
  return sets.map(s => ({ 'Set Number': s.set_number, Quantity: s.quantity }));
}

/** An instruction is attached to the set via a foreign key. */
export async function setBelongsAccount(k: SetsContext, uid: number, sn: string): Promise<boolean> {
  return !!(await detailRepo.setOfAccount(k.db, uid, sn));
}

/** Hits all rows of the set in the write scope: whoever packs the box packs
 * it for everyone who looks into it. */
export async function setLocationForSet(k: SetsContext, uid: number, sn: string, storage: string | null | undefined) {
  const location = normalizeLocation(storage);
  const n = await k.storageLocations.setLocation('set', { writer: uid }, [normalizeSetNumber(sn)], location);
  return { location, n };
}

/** The list can span several accounts, the default is always that of the
 * requester: an inherited star would be a statement about someone else's home. */
export async function locationsWithDefault(k: SetsContext, uid: number, owner: string | undefined) {
  const [locations, preset] = await Promise.all([
    k.storageLocations.locationsFor(uid, owner),
    k.storageLocations.defaultOf(uid),
  ]);
  return { locations, preset };
}
