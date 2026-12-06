/** Optimistic concurrency for the manual lists (migration 0147). */
import { DomainError } from '../infra/errorTexts';

/** If-Match of a PUT or DELETE: the version the client saw, and who asks (the 409 shows the list as they see it). */
export interface IfMatch {
  expected: string;
  viewerId: number;
}

/** The fields of a manual entry an edit can overwrite, as the list shows them. */
export interface EntryState {
  quantity: number;
  unit_price: number | null;
  condition: string | null;
  bl_fig_number?: string | null;
}

/**
 * Refuses an edit made on an older version (If-Match) when it would overwrite something. A positive
 * quantity_delta adds up on any version, and its price and condition land on the new acquisition;
 * a value that already stands there loses nothing. [edit] null is a delete, which always overwrites.
 * Without the entry the route answers 404 as before.
 */
async function requireVersion(
  expected: string | null,
  version: string | undefined,
  edit: Record<string, unknown> | null,
  current: () => Promise<EntryState | undefined>,
): Promise<void> {
  if (expected === null || version === undefined || version === expected) return;
  const now = await current();
  if (!now || (edit && !overwrites(edit, now))) return;
  throw new DomainError('conflict', 'edit_conflict', undefined, { current: now });
}

/** Thrown in the writing transaction when the locked row no longer carries the version the check judged. */
class VersionMoved extends Error {}
const ATTEMPTS = 3;

/** How a guarded write reads its entry: the version outside a transaction, and the row as the list shows it. */
export interface VersionedEntry {
  version(): Promise<string | undefined>;
  listRow(): Promise<EntryState | undefined>;
}

/**
 * The check needs the list row, whose price cache a transaction's context cannot ask; so it runs first,
 * and [write] confirms the version it judged on the row it locks (stillAt), all in its transaction.
 * When another write landed in between, check and write run again; after three moves the newest
 * state goes back as a conflict instead of waiting on a row that keeps changing.
 */
export async function withVersionCheck<T>(
  ifMatch: IfMatch | null,
  edit: Record<string, unknown> | null,
  entry: VersionedEntry,
  write: (seen: string | null) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let seen: string | null = null;
    if (ifMatch) {
      const version = await entry.version();
      await requireVersion(ifMatch.expected, version, edit, () => entry.listRow());
      seen = version ?? null;
    }
    try {
      return await write(seen);
    } catch (e) {
      if (!(e instanceof VersionMoved)) throw e;
      if (attempt >= ATTEMPTS) {
        throw new DomainError('conflict', 'edit_conflict', undefined, { current: await entry.listRow() });
      }
    }
  }
}

/** Inside the writing transaction, with the version of the row it locked (FOR UPDATE): every write path
 * moves the version through a trigger on that row, so none can land between here and the commit. */
export function stillAt(seen: string | null, locked: { version: string } | undefined): void {
  if (seen !== null && locked?.version !== seen) throw new VersionMoved();
}

const sameMoney = (a: unknown, b: number | null) =>
  a == null || b == null ? a == null && b == null : Math.round(Number(a) * 10_000) === Math.round(b * 10_000);

function overwrites(edit: Record<string, unknown>, now: EntryState): boolean {
  const absolute = edit.quantity != null && edit.quantity_delta == null;
  const adds = Number(edit.quantity_delta) > 0;
  return (
    (absolute && Number(edit.quantity) !== now.quantity) ||
    (!adds && edit.unit_price !== undefined && !sameMoney(edit.unit_price, now.unit_price)) ||
    (!adds && edit.condition != null && edit.condition !== now.condition) ||
    (edit.bl_fig_number !== undefined && (edit.bl_fig_number || null) !== (now.bl_fig_number ?? null))
  );
}
