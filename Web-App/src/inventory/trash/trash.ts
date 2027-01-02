import fs from 'node:fs';
import type { Writer } from '../../household';
import type { DbInterface } from '../../../db/database';
import * as repo from '../repository/trash';
import * as purchase from '../repository/purchaseAcquisitions';
import type { TrashKind } from '../repository/trash';
import type { InventoryContext } from '../context';
import type { InventoryReadContract } from '../readContract';
import { failDomain, notFound } from '../../infra/errorTexts';
import { withoutMissingFile } from '../../infra/error';
import { attempt, valueOr } from '../../infra/result';
import { safeDataPath } from '../../infra/dataPath';
import { keysetRequest, nextCursor } from '../../infra/keyset';
import { ENGLISH_TRASH_KINDS_FROM } from '../../contract/version';

export type Kind = TrashKind;

/** The stored kinds stay; only the wire value changes for a client that reads the English one. */
// compat: trash-kinds-old-app
// German on purpose: the stored kinds being translated
const ENGLISH_KIND = { set: 'set', teil: 'part', figur: 'minifig' } as const;
export type WireKind = Kind | 'part' | 'minifig';

/** The kind as this client reads it (X-App-Api, null for a browser or script). */
export function kindForClient<T extends { type: Kind }>(
  e: T,
  apiLevel: number | null,
): Omit<T, 'type'> & { type: WireKind } {
  return (apiLevel ?? 0) >= ENGLISH_TRASH_KINDS_FROM ? { ...e, type: ENGLISH_KIND[e.type] } : e;
}
const RETENTION_DAYS = 30;

function parameter(kind: Kind, userId: number, number: string, colorId: number | null) {
  return kind === 'teil' ? [userId, number, colorId] : [userId, number];
}

/** In the deletion's transaction, BEFORE the DELETEs: if storing fails,
 * nothing is deleted either.
 * @returns the entry's id, or null if there was no master row */
export async function putInTrash(
  k: InventoryContext,
  kind: Kind,
  userId: number,
  number: string,
  colorId: number | null = null,
): Promise<number | null> {
  const p = parameter(kind, userId, number, colorId);
  const rows = await repo.inventoryRows(k.db, k.readContract, kind, p);
  const master = repo.kindTables(kind)[0] ?? '';
  if (!rows[master]?.length) return null;

  const name = await repo.label(k.db, kind, userId, number, colorId);
  return repo.createEntry(k.db, userId, kind, number, kind === 'teil' ? colorId : null, name, rows);
}

/** "Delete everything" of one account (its own rows, never the viewing scope): a few set-based statements in
 * the caller's transaction instead of one savepoint per item. Each item still gets its own entry, so each
 * can be restored on its own. */
export async function trashEverything(k: InventoryContext, uid: number) {
  const ids = await repo.trashEverything(k.db, k.readContract, uid);
  return {
    sets: ids.sets.length,
    parts: ids.parts.length,
    minifigs: ids.minifigs.length,
    trash: [...ids.sets, ...ids.parts, ...ids.minifigs],
  };
}

/** Individual purchases of a set that a quantity reduction removed: the inventory row stays, hence an
 * entry without a `sets` row. Restoring puts the quantities back (restorePurchases).
 * @param rows per purchase the whole row, `quantity` = the removed quantity */
export async function putPurchasesInTrash(
  k: InventoryContext,
  userId: number,
  number: string,
  rows: Record<string, unknown>[],
): Promise<number | null> {
  if (!rows.length) return null;
  const name = await repo.label(k.db, 'set', userId, number, null);
  const emptyTables = Object.fromEntries(repo.kindTables('set').map(t => [t, [] as unknown[]]));
  return repo.createEntry(k.db, userId, 'set', number, null, name, { ...emptyTables, set_acquisitions: rows });
}

/** Back into the row the quantity came from; if it no longer exists, into an identical row of the same day
 * (the unique index allows no second one), otherwise as a new row. Without an inventory row the set has
 * gone entirely in the meantime: then restore its entry first. */
async function restorePurchases(
  tx: DbInterface,
  l: InventoryReadContract,
  e: { user_id: number; number: string },
  purchases: Purchase[],
) {
  if (!(await repo.hasSetRow(tx, l, e.user_id, e.number))) return false;
  for (const k of purchases) {
    const quantity = Number(k.quantity) || 0;
    if (await purchase.addQuantityToEntry(tx, 'set', Number(k.id), e.user_id, quantity)) continue;
    const same = await purchase.entryOnSameDay(tx, 'set', e.user_id, [e.number], String(k.day), -1, {
      condition: String(k.condition ?? 'N'),
      price: k.purchase_price == null ? null : Number(k.purchase_price),
      estimated: !!k.price_estimated,
      currency: k.currency == null ? null : String(k.currency),
    });
    if (same && (await purchase.addQuantityToEntry(tx, 'set', same, e.user_id, quantity))) continue;
    await repo.writeBack(tx, 'set', { set_acquisitions: [k] });
  }
  return true;
}
type Purchase = Record<string, unknown>;

export interface TrashEntry {
  id: number;
  user_id: number;
  type: Kind;
  number: string;
  color_id: number | null;
  color_name: string;
  label: string | null;
  count: number;
  deleted_at: string;
  purge_at: string;
}

/** Without paging the released app and older callers get the newest ones up to this many, as before. */
const PAGE_AT_MOST = 500;

/** `total` counts every entry the search finds, so that a list that ends early says so. */
export async function listTrash(
  k: InventoryContext,
  uidsChoice: Writer | number[],
  w: { search?: string | undefined; page?: number | undefined; page_size?: number | undefined } & KeysetQuery = {},
): Promise<{ entries: TrashEntry[]; total: number; next_cursor?: string | null }> {
  const uids = await k.household.writeScopeFrom(uidsChoice);
  const keyset = keysetRequest(w.cursor, 2, w.with_total);
  const limit = Math.min(PAGE_AT_MOST, Math.max(1, w.page_size || PAGE_AT_MOST));
  const search = w.search?.trim() || null;
  const rows = await k.trash.entries(uids, {
    search,
    after: keyset?.after ?? null,
    limit,
    // The cursor already says where the page begins.
    offset: keyset ? 0 : limit * (Math.max(1, w.page || 1) - 1),
    retentionDays: RETENTION_DAYS,
  });
  const total = keyset?.knownTotal ?? (await k.trash.countEntries(uids, search));
  return {
    entries: rows.map(({ at: _at, ...entry }) => entry),
    total,
    ...(keyset ? { next_cursor: nextCursor(rows, limit, total, r => [r.at, r.id]) } : {}),
  };
}
type KeysetQuery = { cursor?: string | undefined; with_total?: boolean | undefined };

export type Restoration = { type: Kind; number: string; user_id: number };

/** If the element exists again in the meantime, a unique index applies — then
 * nothing is changed and the entry stays. */
export async function restore(k: InventoryContext, uidsChoice: Writer | number[], id: number): Promise<Restoration> {
  const uids = await k.household.writeScopeFrom(uidsChoice);
  try {
    return await k.transact(async (t): Promise<Restoration> => {
      const e = await repo.lockTrashEntry(t.db, id, uids);
      if (!e) notFound();
      const kind = e.type as Kind;
      const purchases = kind === 'set' && !e.rows?.sets?.length ? (e.rows?.set_acquisitions ?? []) : null;
      if (purchases) {
        if (!(await restorePurchases(t.db, t.readContract, { user_id: e.user_id, number: e.number }, purchases)))
          notFound();
        await repo.removeTrashEntry(t.db, id);
        return { type: kind, number: e.number, user_id: e.user_id };
      }
      await repo.writeBack(t.db, kind, e.rows ?? {});
      if (e.rows?.instructions?.length) await t.restoreInstructions(t.db, e.rows.instructions);
      await repo.removeTrashEntry(t.db, id);
      return { type: kind, number: e.number, user_id: e.user_id };
    });
  } catch (err) {
    if ((err as { code?: string })?.code === '23505') failDomain('conflict', 'trash_already_exists');
    throw err;
  }
}

/** The file of an uploaded instruction, as the database names it ("/data/uploads/<account>/<file>"). */
const uploadedFile = (stored: string) =>
  stored.startsWith('/data/uploads/')
    ? safeDataPath('uploads', stored.slice('/data/uploads/'.length).split('/'))
    : null;

/** Removes uploaded files that no instruction and no trash entry of any account names any more. After the
 * commit: a file deleted before a rollback would be missing for good, one left over only costs space. */
export async function removeUnusedUploads(k: InventoryContext, paths: string[]): Promise<void> {
  for (const stored of paths) {
    const file = uploadedFile(stored);
    if (!file) continue;
    // If the database does not say whether someone still needs the file, it stays.
    const used = valueOr(await attempt('trash:file-still-used', repo.fileUsed(k.db, stored)), true);
    if (!used) await fs.promises.unlink(file).catch(withoutMissingFile('trash:delete-file'));
  }
}

async function purged(k: InventoryContext, gone: repo.Purged): Promise<number> {
  await removeUnusedUploads(k, gone.files);
  return gone.entries;
}

export async function deleteFinal(k: InventoryContext, uidsChoice: Writer | number[], id: number): Promise<void> {
  const uids = await k.household.writeScopeFrom(uidsChoice);
  if (!(await purged(k, await k.trash.removeEntryOfAccount(id, uids)))) notFound();
}

export async function emptyTrash(k: InventoryContext, uidsChoice: Writer | number[]): Promise<number> {
  const uids = await k.household.writeScopeFrom(uidsChoice);
  return purged(k, await k.trash.removeAll(uids));
}

export async function cleanUpTrash(k: InventoryContext): Promise<number> {
  return purged(k, await k.trash.removeOlder(RETENTION_DAYS));
}
