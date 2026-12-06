/** Optimistic concurrency for the manual lists (migration 0147). */
import { DomainError } from '../infra/errorTexts';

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
export async function requireVersion(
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
