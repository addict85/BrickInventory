/** One rule for three kinds, so the webapp and the app don't drift apart. */
import { moneyInput } from '../contract/money';
import type { Viewer } from '../household';
import { Degradations } from '../infra/result';
import { inventoryKey } from '../../db/txLock';
import { failDomain, type ErrorCode } from '../infra/errorTexts';
import { quantityForSet, positionQuantity, priceColumn, type AcquisitionKind } from '../inventory/readPort';
import { inventoryQuantity, conditionOf } from '../contract/input';
import type { CollectionContext } from './context';

export type { AcquisitionKind } from '../inventory/readPort';
type Keys = Array<string | number>;

interface Kind {
  notFound: ErrorCode;
  /** In this row's condition, if the price is cleared. */
  resolvePrice: (uid: number, keys: Keys, cond: string | null) => Promise<number | null>;
  /** The whole item goes, through the trash like its explicit deletion. Inside the transaction: `t` is its
   * context. @returns the trash entry, or null if there was no item */
  removeItem: (t: CollectionContext, ownerId: number, keys: Keys) => Promise<number | null>;
}

const kinds = (k: CollectionContext): Record<AcquisitionKind, Kind> => ({
  set: {
    notFound: 'acquisition_not_found',
    resolvePrice: (uid, [sn], cond) => k.finances.currentMarketPrice(String(sn), uid, cond || null),
    // Same as explicit deletion: the set's parts and minifigs would otherwise
    // sit in the parts/minifigs list and finance totals without a set.
    removeItem: async (t, ownerId, [sn]) => {
      const entry = await t.inventoryTrash.putInTrash('set', ownerId, String(sn));
      await t.sets.deleteSetRows([ownerId], String(sn));
      return entry;
    },
  },
  part: {
    notFound: 'not_found',
    resolvePrice: (uid, [pn, cid], cond) => k.finances.currentPartMarketPrice(String(pn), Number(cid), uid, cond),
    // Only the manual holding; set parts go with their set.
    removeItem: async (t, ownerId, keys) => {
      const entry = await t.inventoryTrash.putInTrash('teil', ownerId, String(keys[0]), Number(keys[1]));
      await t.inventory.deleteManual('part', ownerId, keys);
      return entry;
    },
  },
  fig: {
    notFound: 'not_found',
    resolvePrice: async (uid, [fn], cond) =>
      k.finances.currentMinifigMarketPrice(
        String(fn),
        uid,
        await k.bricklink.blFetchNumber('fig', String(fn), uid),
        cond,
      ),
    removeItem: async (t, ownerId, keys) => {
      // German on purpose: stored trash kind, read by the released app
      const entry = await t.inventoryTrash.putInTrash('figur', ownerId, String(keys[0]));
      await t.inventory.deleteManual('fig', ownerId, keys);
      return entry;
    },
  },
});

interface Row {
  id: number;
  user_id: number;
  quantity: number;
  condition: string | null;
  price: number | null;
  price_estimated: boolean;
  currency: string;
  purchase_day: string;
}

/** Only for the lock key and price fallback; the query inside the transaction checks the rights. */
async function currentEntry(k: CollectionContext, kind: AcquisitionKind, uid: number, id: number, keys: Keys) {
  return k.inventory.acquisition.inWriteScope(kind, id, await k.household.writeScope(uid), keys);
}

/** null: no row. A read error propagates, a fallback would hide the cause inside the transaction (every
 * command after is lost then, 25P02). */
function holdingQuantity(
  t: CollectionContext,
  kind: AcquisitionKind,
  ownerId: number,
  keys: Keys,
): Promise<number | null> {
  return kind === 'set' ? quantityForSet(ownerId, String(keys[0]), t.db) : positionQuantity(kind, ownerId, keys, t.db);
}

/** Write scope: a sub-account must not write backwards. */
async function rowInWriteScope(
  t: CollectionContext,
  kind: AcquisitionKind,
  wids: number[],
  id: number,
  keys: Keys,
): Promise<Row> {
  const a = kinds(t)[kind];
  const row = await t.inventory.acquisition.inWriteScope(kind, id, wids, keys);
  if (!row) failDomain('not_found', a.notFound);
  return row;
}

async function response(
  k: CollectionContext,
  kind: AcquisitionKind,
  uid: number,
  keys: Keys,
  payload: Record<string, unknown>,
) {
  return kind === 'set' ? k.sets.withSetAggregate(uid, String(keys[0]), payload) : payload;
}

export interface Change {
  quantity?: unknown;
  condition?: unknown;
  date?: unknown;
  owner_user_id?: unknown;
  [price: string]: unknown;
}

/** Like moveSet(): opposite directions lock both accounts' rows in reverse order. */
async function moveToOwner(
  k: CollectionContext,
  kind: AcquisitionKind,
  uid: number,
  id: number,
  keys: Keys,
  body: Change,
) {
  const from = await k.household.moveSource(uid, kind, id);
  const to = await k.household.writeTargetOrNull(uid, body.owner_user_id);
  if (to === null) failDomain('forbidden', 'no_write_access');
  if (from === to) return { unchanged: true };
  const moved = await k.transact(
    t =>
      kind === 'set'
        ? t.sets.setEntriesReassign(String(keys[0]), from, to, [id])
        : t.inventory.manualEntryReassign(kind, keys, id, from, to),
    { locks: [{ account: from, key: inventoryKey(kind, keys) }], repeatAtConflict: true },
  );
  return { from_user_id: from, to_user_id: to, ...moved };
}

/** The market-price fallback runs before the transaction, or a network call would
 * hold the lock and connection open. If the market price doesn't arrive, the price stays
 * empty; the response says so in `degraded`. */
async function incomingPrice(
  k: CollectionContext,
  kind: AcquisitionKind,
  at: { uid: number; id: number; keys: Keys },
  body: Change,
  degradations: Degradations,
): Promise<{ value: number | null; estimated: boolean }> {
  const { condition } = body;
  const p = moneyInput(body[priceColumn(kind)], priceColumn(kind));
  if (p !== null) return { value: p, estimated: false };
  const previous = condition ? null : ((await currentEntry(k, kind, at.uid, at.id, at.keys))?.condition ?? null);
  const market = kinds(k)[kind].resolvePrice(at.uid, at.keys, String(condition || previous || '') || null);
  return { value: await degradations.orElse('market-price', market, null), estimated: true };
}

function newDateOf({ date }: Change): string | null {
  if (date === undefined || date === null || date === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) failDomain('invalid', 'date_invalid');
  return String(date);
}

type Tx = Parameters<Parameters<CollectionContext['transact']>[0]>[0];

async function changeInTransaction(
  t: Tx,
  kind: AcquisitionKind,
  at: { uid: number; id: number; keys: Keys },
  body: Change,
  price: { value: number | null; estimated: boolean } | undefined,
): Promise<void> {
  const { uid, id, keys } = at;
  const { quantity, condition } = body;
  const wids = await t.household.writeScope(uid);
  const acq = await rowInWriteScope(t, kind, wids, id, keys);
  // From here on the row's owner counts, not the viewer.
  const ownerId = Number(acq.user_id);
  const newDate = newDateOf(body);
  const hasCondition = condition !== undefined && condition !== null;
  const targetCondition = hasCondition ? conditionOf(condition) : acq.condition || 'N';
  const targetEstimated = price ? price.estimated && price.value != null : !!acq.price_estimated;
  // Checked against the values AFTER this change.
  if (newDate || price || hasCondition)
    await refuseDateClash(t, kind, { ownerId, keys, id, acq }, { newDate, price, targetCondition, targetEstimated });
  const hasQuantity = quantity !== undefined && quantity !== null;
  // At least one: an item only goes by being deleted, which passes through the trash.
  await t.inventory.acquisition.change(kind, id, wids, {
    ...(hasQuantity ? { quantity: inventoryQuantity(quantity, 1) } : {}),
    ...(price ? { price: { value: price.value, estimated: targetEstimated } } : {}),
    ...(hasCondition ? { condition: targetCondition } : {}),
    ...(newDate ? { date: newDate } : {}),
  });
}

type AcquisitionRow = Awaited<ReturnType<typeof rowInWriteScope>>;

async function refuseDateClash(
  t: Tx,
  kind: AcquisitionKind,
  at: { ownerId: number; keys: Keys; id: number; acq: AcquisitionRow },
  target: {
    newDate: string | null;
    price: { value: number | null } | undefined;
    targetCondition: string;
    targetEstimated: boolean;
  },
): Promise<void> {
  const { ownerId, keys, id, acq } = at;
  const clash = await t.inventory.purchaseOnSameDay(
    kind,
    ownerId,
    keys,
    target.newDate || acq.purchase_day,
    id,
    target.targetCondition,
    { price: target.price ? target.price.value : acq.price, estimated: target.targetEstimated, currency: acq.currency },
  );
  if (clash) failDomain('conflict', 'date_taken');
}

export async function changeAcquisition(
  k: CollectionContext,
  kind: AcquisitionKind,
  uid: number,
  id: number,
  keys: Keys,
  body: Change,
) {
  const rawPrice = body[priceColumn(kind)];
  const ownerReq = body.owner_user_id;
  if (ownerReq !== undefined && ownerReq !== null && ownerReq !== '') return moveToOwner(k, kind, uid, id, keys, body);

  const at = { uid, id, keys };
  const degradations = new Degradations();
  const price = rawPrice !== undefined ? await incomingPrice(k, kind, at, body, degradations) : undefined;
  const owner = (await currentEntry(k, kind, uid, id, keys))?.user_id ?? uid;
  await k.transact(t => changeInTransaction(t, kind, at, body, price), {
    locks: [{ account: owner, key: inventoryKey(kind, keys) }],
  });
  return response(k, kind, uid, keys, { ...degradations.detail() });
}

/** With its last purchase the whole item goes, as if it had been deleted: through the trash, so that the
 * storage location, the missing parts and the uploaded instructions come back with an undo. */
export async function deleteAcquisition(
  k: CollectionContext,
  kind: AcquisitionKind,
  uid: number,
  id: number,
  keys: Keys,
) {
  const a = kinds(k)[kind];
  const owner = (await currentEntry(k, kind, uid, id, keys))?.user_id ?? uid;
  const { left, trash } = await k.transact(
    async t => {
      const acq = await rowInWriteScope(t, kind, await t.household.writeScope(uid), id, keys);
      const ownerId = Number(acq.user_id);
      const left = ((await holdingQuantity(t, kind, ownerId, keys)) ?? 0) - Number(acq.quantity);
      if (left <= 0) return { left: 0, trash: await a.removeItem(t, ownerId, keys) };
      await t.inventory.acquisition.remove(kind, id, ownerId);
      return { left, trash: null };
    },
    { locks: [{ account: owner, key: inventoryKey(kind, keys) }] },
  );
  return response(k, kind, uid, keys, { new_quantity: left, ...(trash === null ? {} : { trash: [trash] }) });
}

export async function setAcquisitionsForSet(k: CollectionContext, scope: Viewer | number[], setNumber: string) {
  return k.setAcquisitions.inScope(await k.household.scopeFrom(scope), setNumber);
}
