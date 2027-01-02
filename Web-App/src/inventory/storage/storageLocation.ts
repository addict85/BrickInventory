/** The storage location is attached to sets, parts and figures; listing and clearing are
 * therefore here once instead of per route (setting: setStorageLocation.ts). */
import type { InventoryContext } from '../context';
import * as places from '../repository/storageLocation';
import type { StorageTable } from '../repository/storageLocation';
import { asIds, type Viewer, type ScopeInput } from '../../household';
import { failDomain } from '../../infra/errorTexts';

/** Domain-wise, not technical (the column is TEXT): the name must fit on a
 * tile, and a refusal is better than a truncated name. */
export const LOCATION_MAX_CHARS = 60;

export type StorageKind = StorageTable;

/** Empty and NULL are the same: an empty text would be a place called "nothing"
 * in every selection list (migration 0018, folded into db/base.sql). */
export function normalizeLocation(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (s.length > LOCATION_MAX_CHARS) failDomain('invalid', 'storage_too_long');
  return s;
}

/** `user_id`, because a list can span several accounts and the
 * UI must know whose entry it is editing. */
export interface Storage {
  id: number;
  user_id: number;
  name: string;
}

function nameOrError(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) failDomain('invalid', 'storage_empty');
  if (s.length > LOCATION_MAX_CHARS) failDomain('invalid', 'storage_too_long');
  return s;
}

/** Who may see whose list is decided by the household; the IDs come along. */
export async function locationsOf(k: InventoryContext, userIds: number[]): Promise<Storage[]> {
  const rows = await places.accountLocations(k.db, userIds);
  type Row = { id: string | number; user_id: string | number; name: string };
  return ((rows as Row[]) || []).map(r => ({
    id: parseInt(String(r.id), 10),
    user_id: parseInt(String(r.user_id), 10),
    name: r.name,
  }));
}

/** No error if it exists: when setting a storage location a refusal would be nonsense. */
export async function createStorage(
  k: InventoryContext,
  userId: number,
  name: string | undefined,
): Promise<{ location: Storage; was_new: boolean }> {
  const n = nameOrError(name);
  const isNew = await places.insertLocation(k.db, userId, n);
  if (isNew)
    return { location: { id: parseInt(String(isNew.id), 10), user_id: userId, name: isNew.name }, was_new: true };
  const previous = await places.locationByName(k.db, userId, n);
  // Without a hit something other than a duplicate went wrong — better a
  // refusal than a silent "already there".
  if (!previous) failDomain('internal', 'storage_unknown');
  return { location: { id: parseInt(String(previous.id), 10), user_id: userId, name: previous.name }, was_new: false };
}

/** The assignment is an ID; the new name thus applies everywhere immediately. */
export async function renameStorage(
  k: InventoryContext,
  userId: number,
  id: number,
  name: string | undefined,
): Promise<Storage> {
  const isNew = nameOrError(name);
  const previous = await places.locationName(k.db, id, userId);
  if (!previous) failDomain('not_found', 'storage_unknown');
  // The refusal beforehand is easier to understand than the error at the index.
  const collision = await places.otherLocationSameNamed(k.db, userId, isNew, id);
  if (collision) failDomain('conflict', 'storage_duplicate');
  await places.writeLocationNames(k.db, id, userId, isNew);
  return { id, user_id: userId, name: isNew };
}

/** Refusal as long as something is still in it: silent clearing would lose assignments
 * the deleting user did not have in view, with no way back. */
export async function deleteStorage(k: InventoryContext, userId: number, id: number): Promise<void> {
  await k.transact(async t => {
    // Locked first: whoever is putting something there at this moment is waited for, and then counts. Without the
    // lock the deletion would empty that assignment (the reference is SET NULL).
    const location = await places.lockedLocation(t.db, id, userId);
    if (!location) failDomain('not_found', 'storage_unknown');
    // All three tables, via the ID: otherwise a place could be deleted that
    // only holds figures or is assigned with a different spelling.
    const occupied = await places.locationOccupancy(t.db, k.readContract, userId, id);
    if (parseInt(String(occupied?.n ?? 0), 10) > 0) failDomain('conflict', 'storage_in_use');
    await places.removeLocation(t.db, id, userId);
  });
}

/** ONE query over all tables, so that not every UI merges by itself. */
export async function storages(k: InventoryContext, scopeChoice: Viewer | ScopeInput) {
  const scope = await k.household.scopeFrom(scopeChoice);
  const uids = asIds(scope);
  // Grouped by NAME, on purpose: "basement" of grandfather and grandchild
  // are two stock rows, but belong together in the overview.
  const rows = await places.locationsWithInventory(k.db, k.readContract, uids);
  // SUM() comes from the driver as a string; hence parseInt below.
  type Row = { location: string; sets: string | number; parts: string | number; minifigs: string | number };
  return ((rows as Row[]) || []).map(r => ({
    location: r.location,
    sets: parseInt(String(r.sets), 10) || 0,
    parts: parseInt(String(r.parts), 10) || 0,
    minifigs: parseInt(String(r.minifigs), 10) || 0,
  }));
}

/** For the default the ID counts: a renamed place stays the default. */
export const DEFAULT_KEY = 'default_storage_id';

/** Only a place of the account: a default whose place was deleted is none, and a foreign ID does not count. */
export async function defaultOf(k: InventoryContext, userId: number): Promise<Storage | null> {
  const id = Number.parseInt(String((await k.settings.userValue(userId, DEFAULT_KEY)) ?? '').trim(), 10);
  const row = Number.isInteger(id) ? await places.locationOfAccount(k.db, id, userId) : undefined;
  if (!row) return null;
  return { id: parseInt(String(row.id), 10), user_id: parseInt(String(row.user_id), 10), name: row.name };
}

/** Without a place passed along the default applies — for every acquisition path. */
export async function locationForNewEntry(k: InventoryContext, userId: number, given: unknown): Promise<string | null> {
  // The length limit first: a place that is too long should be refused before anything
  // is created.
  const location = normalizeLocation(given);
  if (location) return location;
  if (given !== undefined && given !== null) return null;
  return (await defaultOf(k, userId))?.name ?? null;
}
