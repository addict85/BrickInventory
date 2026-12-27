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
import { attempts, valueOr, Degradations } from '../infra/result';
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
async function priceForNewEntry(sk: SetsContext, userId: number, setNumber: string) {
  // Via the scope: with a bare ID the main account would not find the sub-account's set.
  const scope = valueOr(await attempts('sets:purchase-price-view', sk.household.scopeIds(userId)), [userId]);
  const cond = await sk.finances.setState(scope, setNumber);
  // The ACCOUNT's currency: the price is looked up and stored in it.
  const currency = String(await sk.settings.userValue(userId, 'currency', DEFAULT_CURRENCY));
  const cached = valueOr(
    await attempts('set-service:cached', sk.finances.marketPriceFromCache(setNumber, currency, cond)),
    null,
  );
  let pp = cached?.market_price || null;
  if (!pp)
    pp = valueOr(
      await attempts('set-service:current-market-price', sk.finances.currentMarketPrice(setNumber, userId, cond)),
      null,
    );
  if (!pp) {
    // The history fills the gap when cache and BrickLink quota come up empty during CSV import; otherwise
    // the acquisition would be created without a purchase price.
    const hist = valueOr(
      await attempts('set-service:hist', sk.finances.marketPriceFromHistory(setNumber, currency, cond)),
      null,
    );
    pp = hist?.market_price || null;
  }
  return { price: pp, condition: cond, estimated: pp != null, currency };
}

/** @param pricePlan determined beforehand; without it, it is fetched here — then
 *        sk must NOT be a transaction, because a network call is involved. */
async function alignEntriesToQuantity(
  sk: SetsContext,
  userId: number,
  setNumber: string,
  newTotalQty: number,
  pricePlan: { price: number | null; condition: string; estimated?: boolean; currency?: string } | null = null,
) {
  // No catch: with an empty list after a read error the adjustment would book the whole quantity anew.
  const rows: { id: number; quantity: number; created_at: Date }[] = await repo.setEntriesNewestFirst(
    sk.db,
    userId,
    setNumber,
  );
  const current = rows.reduce((sum: number, r: { quantity?: number | null }) => sum + (r.quantity || 0), 0);
  const delta = newTotalQty - current;
  if (delta === 0) return [];
  if (delta > 0) {
    // Topping up or a new daily row is decided by addPurchaseAtTag(), so that the rule exists only once.
    const plan = pricePlan ?? (await priceForNewEntry(sk, userId, setNumber));
    await bookEntry(sk, {
      account: userId,
      setNumber,
      quantity: rows.length ? delta : newTotalQty,
      purchasePrice: plan.price,
      condition: rows.length ? plan.condition : plan.condition || 'N',
      estimated: !!plan.estimated,
      currency: plan.currency ?? null,
    });
    return [];
  }
  return dropNewest(sk, userId, rows, -delta);
}

/** Takes the surplus off the newest entries first; @returns what was taken, for the undo. */
async function dropNewest(sk: SetsContext, userId: number, rows: { id: number; quantity: number }[], surplus: number) {
  let rest = surplus;
  const dropped: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (rest === 0) break;
    const take = Math.min(r.quantity, rest);
    const row = await repo.setEntryAsJson(sk.db, r.id);
    if (row) dropped.push({ ...row, quantity: take });
    if (take >= r.quantity) await sk.inventory.acquisition.remove('set', r.id, userId);
    else await sk.inventory.acquisition.change('set', r.id, [userId], { quantity: r.quantity - take });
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

/** The LAST acquisition, because the detail dialog edits exactly that one.
 * @param field  fixed column name, NOT an input from outside */
async function writeInLastEntry(
  sk: SetsContext,
  field: 'purchase_price' | 'condition',
  value: number | string | null,
  ownerId: number,
  sn: string,
) {
  await sk.inventory.setNewest('set', field === 'purchase_price' ? 'price' : 'condition', value, ownerId, [sn]);
}

type SetChange = Input<'PUT /api/v2/sets/:setNumber'>;

/** Relative, so that two concurrent "+1" yield two instead of overwriting each other. In the household
 * every quantity belongs to one account; without a value to the own one. A foreign one only in the write scope. */
async function changeSetQuantity(
  sk: SetsContext,
  uid: number,
  sn: string,
  body: SetChange,
  wids: number[],
  ab: Degradations,
): Promise<{ trash: number | null; dropped: ReturnType<typeof droppedResponse> }> {
  let trash: number | null = null;
  let dropped: ReturnType<typeof droppedResponse> = [];
  const hasDelta = body.quantity_delta !== undefined && body.quantity_delta !== null;
  const delta = hasDelta ? Number(body.quantity_delta) : null;
  if (delta !== null && (!Number.isInteger(delta) || Math.abs(delta) > 9999)) failDomain('invalid', 'value_invalid');
  const target = body.owner_user_id == null ? uid : Number(body.owner_user_id);
  if (!wids.includes(target)) failDomain('forbidden', 'no_write_access');
  const desiredTotal = delta === null ? inventoryQuantity(body.quantity) : null;
  const readField = await sk.household.scopeIds(uid);
  // The household is displayed, only the target account is changed.
  const ownTargetOf = async (s: SetsContext) => {
    const totalBefore = await repo.setQuantity(s.db, 'scope', readField, sn);
    const ownBefore = await repo.setQuantity(s.db, 'one', target, sn);
    // Capped at 0: I cannot take away copies of another account.
    const change = delta ?? Number(desiredTotal) - totalBefore;
    return { ownBefore, ownTarget: Math.max(0, ownBefore + change) };
  };
  // The market price is fetched BEFORE the lock (network call); what counts is the calculation within the lock.
  const upfront = await ownTargetOf(sk);
  const plan =
    upfront.ownTarget > upfront.ownBefore
      ? await ab.orElse('purchase-price', priceForNewEntry(sk, target, sn), { price: null, condition: 'N' })
      : { price: null, condition: 'N' };
  await sk.transact(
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
        const route = await alignEntriesToQuantity(t, target, sn, ownTarget, plan);
        dropped = droppedResponse(route);
        trash = await t.inventoryTrash.putPurchasesInTrash(target, sn, route);
      }
    },
    { locks: [{ account: target, key: sn }] },
  );
  return { trash, dropped };
}

/** Without a price the market price in the condition of the LAST acquisition, otherwise the price for
 * "new" would come. No catch: after a read error the new price would otherwise go into a used set. */
async function changeSetPurchasePrice(sk: SetsContext, ownerId: number, sn: string, price: number | null) {
  let pp = price;
  if (pp === null || Number.isNaN(pp)) {
    const lastCond = await repo.stateNewestSetEntry(sk.db, ownerId, sn);
    pp = await sk.finances.currentMarketPrice(sn, ownerId, lastCond?.condition || null);
  }
  await writeInLastEntry(sk, 'purchase_price', pp !== null && !Number.isNaN(pp) ? pp : null, ownerId, sn);
}

export async function changeSet(sk: SetsContext, uid: number, sn: string, body: SetChange) {
  // WRITE scope instead of the own ID, otherwise a set of the sub-account would find no row.
  const _wids = await sk.household.writeScope(uid);
  // The OWN row wins, otherwise the table order would decide.
  const existing = await repo.setRowInWriteField(sk.db, _wids, sn, uid);
  if (!existing) failDomain('not_found', 'set_not_found');
  // From here on the OWNER counts, otherwise acquisitions would arise in the wrong account.
  const ownerId = parseInt(String(existing.user_id), 10);

  const hasQuantity =
    (body.quantity_delta !== undefined && body.quantity_delta !== null) ||
    (body.quantity !== undefined && body.quantity !== null);
  // A market price that did not come, or a quantity that could not be read back, is listed in `degraded`.
  const ab = new Degradations();
  const { trash, dropped } = hasQuantity
    ? await changeSetQuantity(sk, uid, sn, body, _wids, ab)
    : { trash: null, dropped: [] };
  // With a quantity change the app sends the old price and condition as an echo; applied, they would overwrite
  // the market price of the new acquisition.
  if (body.purchase_price !== undefined && !hasQuantity)
    await changeSetPurchasePrice(sk, ownerId, sn, body.purchase_price);
  // null means "not set", not 'N'.
  if (body.condition !== undefined && body.condition !== null && !hasQuantity) {
    // ownerId: with the caller the UPDATE would hit no row for the sub-account.
    await writeInLastEntry(sk, 'condition', conditionOf(body.condition), ownerId, sn);
  }
  // Writing is already done; if only reading back fails, the response says "unknown" instead of 0.
  const after = await ab.orElse(
    'quantity',
    async () => (await repo.setQuantity(sk.db, 'scope', await sk.household.scopeIds(uid), sn)) ?? 0,
    null,
  );
  return {
    quantity: after,
    ...(trash ? { trash } : {}),
    ...(dropped.length ? { dropped } : {}),
    ...ab.detail(),
  };
}

/** The sets CSV in chunks, read through a cursor: the caller holds the transaction (the data export). */
export async function* setsCsvChunks(sk: SetsContext, uid: number) {
  const missing = await sk.inventory.missingParts.missingOfAccount(uid);
  yield* csvChunks(
    ['set_number', 'quantity', 'purchase_price', 'condition', 'acquired_at', 'missing_parts'],
    repo.setsCsvBatches(sk.db, uid),
    r => ({
      ...r,
      purchase_price: amountForCsv(r.purchase_price),
      missing_parts: r.first_line ? missingAsText(missing.get(String(r.set_number)) ?? []) : '',
    }),
  );
}

/** The same file whole, for a single download. */
export function setsAsCsv(sk: SetsContext, uid: number) {
  return readTogether(sk, async t => csvText(setsCsvChunks(t, uid)));
}

export async function rebrickableList(sk: SetsContext, uid: number) {
  const sets = await detailRepo.setsWithQuantity(sk.db, uid);
  return sets.map(s => ({ 'Set Number': s.set_number, Quantity: s.quantity }));
}

/** An instruction is attached to the set via a foreign key. */
export async function setBelongsAccount(sk: SetsContext, uid: number, sn: string): Promise<boolean> {
  return !!(await detailRepo.setOfAccount(sk.db, uid, sn));
}

/** Hits all rows of the set in the write scope: whoever packs the box packs
 * it for everyone who looks into it. */
export async function setLocationForSet(sk: SetsContext, uid: number, sn: string, storage: string | null | undefined) {
  const location = normalizeLocation(storage);
  const n = await sk.storageLocations.setLocation('set', { writer: uid }, [normalizeSetNumber(sn)], location);
  return { location, n };
}

/** The list can span several accounts, the default is always that of the
 * requester: an inherited star would be a statement about someone else's home. */
export async function locationsWithDefault(sk: SetsContext, uid: number, owner: string | undefined) {
  const [locations, preset] = await Promise.all([
    sk.storageLocations.locationsFor(uid, owner),
    sk.storageLocations.defaultOf(uid),
  ]);
  return { locations, preset };
}
