/** The keyset order of the minifig groups. Apart from minifigsList.ts because context.ts binds every export
 * there to the database, and a constant or a pure function cannot be bound. */
import { MINIFIG } from '../../catalog/readPort';
import type { KeyColumn, KeyValue } from '../../infra/keyset';

/** Name, number and source make the order of the groups unique, so a keyset can continue after any group. */
export const FIG_KEY_COLUMNS: KeyColumn[] = [
  { sql: `MAX(${MINIFIG.name})`, descending: false },
  { sql: 'LOWER(TRIM(m.fig_number))', descending: false },
  { sql: 'm.source', descending: false },
];
export const FIG_KEY_LENGTH = FIG_KEY_COLUMNS.length;

/** The sort key of a returned group; the cursor of the next page carries it. */
export function figSortKey(r: { fig_name?: unknown; fig_key?: unknown; source?: unknown }): KeyValue[] {
  const text = (v: unknown) => (v == null ? null : String(v));
  return [text(r.fig_name), text(r.fig_key), text(r.source)];
}
