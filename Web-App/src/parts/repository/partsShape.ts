// The shape of the parts list: filter, sort orders with their keyset columns, and the row.

import { rbPartCategoriesTable, rbPartsTable } from '../../catalog/readPort';
import type { KeyColumn, KeyValue } from '../../infra/keyset';

export interface PartsFilter {
  color?: string | null;
  category?: string | number | null;
  search?: string | null;
  /** A second text of the same search: found by either. */
  searchAlso?: string | null;
  spare?: '0' | '1' | null;
  set_number?: string | null;
  storage?: string | null;
  withoutManual?: boolean;
  /** Only these groups of the summary (BrickLink number and color), for the list of changes. */
  groups?: { keys: string[]; colors: number[] } | null;
}

export type PartsOrder = 'color' | 'name' | 'quantity' | 'category';

/** Fixed list, because the value goes into the query as SQL. */
export function partsOrder(value: unknown): PartsOrder {
  return value === 'name' || value === 'quantity' || value === 'category' ? value : 'color';
}

export type SortParts = { color: string; name: string; quantity: string; category: string; number: [string, string] };

/** The number keys last make the order unique: stable pages, and a keyset can continue after any row. */
export function orderColumns(o: PartsOrder, sp: SortParts): KeyColumn[] {
  const asc = (sql: string): KeyColumn => ({ sql, descending: false });
  const number = sp.number.map(asc);
  if (o === 'name') return [asc(sp.name), asc(sp.color), ...number];
  if (o === 'quantity') return [{ sql: sp.quantity, descending: true }, asc(sp.name), ...number];
  if (o === 'category') return [asc(sp.category), asc(sp.name), ...number];
  return [asc(sp.color), asc(sp.name), ...number];
}

/** A stored category is an id of rb_part_categories or an entered name; a part without one takes the
 * catalog's. `a` prefixes the aliases, so the joins sit beside a query's own. */
export const categoryJoin = (column: string, number: string, a = '') => `
      LEFT JOIN ${rbPartCategoriesTable()} ${a}rc
             ON ${a}rc.id = (CASE WHEN ${column} ~ '^[0-9]+$' THEN ${column}::int ELSE NULL END)
      LEFT JOIN ${rbPartsTable()} ${a}rp ON ${a}rp.part_num = ${number}
      LEFT JOIN ${rbPartCategoriesTable()} ${a}rp_cat ON ${a}rp_cat.id = ${a}rp.part_cat_id`;

/** The English name the category filter shows; a bare id without a catalog entry is none. */
export const categoryLabel = (column: string, a = '') =>
  `COALESCE(${a}rc.name, ${a}rp_cat.name, CASE WHEN ${column} ~ '^[0-9]+$' THEN NULL ELSE NULLIF(${column}, '') END)`;

export const orderSql = (columns: KeyColumn[]) =>
  columns.map(c => `${c.sql} ${c.descending ? 'DESC' : 'ASC'}`).join(', ');

/** The sort key of a returned row, in the order of orderColumns(); `number` is the row's own group key. */
export function partsSortKey(o: PartsOrder, r: PartRow & { sort_key?: string }): KeyValue[] {
  const number: KeyValue[] = [r.sort_key ?? r.part_number, r.color_id];
  const quantity = r.total_quantity == null ? null : Number(r.total_quantity);
  if (o === 'name') return [r.part_name, r.color_name, ...number];
  if (o === 'quantity') return [quantity, r.part_name, ...number];
  if (o === 'category') return [r.category_label ?? null, r.part_name, ...number];
  return [r.color_name, r.part_name, ...number];
}

export const PARTS_KEY_LENGTH = 4;

export interface PartRow {
  part_number: string;
  bl_part_number: string;
  part_name: string | null;
  color_id: number;
  color_name: string | null;
  color_hex: string | null;
  category_name: string | null;
  /** Only ordered by category: the name the list is sorted and jumped by. */
  category_label?: string | null;
  image_url: string | null;
  image_local: string | null;
  is_spare: boolean;
  total_quantity: number;
  storage: string | null;
  in_sets?: string | null;
}

export interface Page {
  size: number;
  offset: number;
  withSets: boolean;
  order: PartsOrder;
  /** Keyset: continue after this sort key instead of skipping `offset` rows. */
  after?: KeyValue[] | null;
  /** Without the total count (a keyset page after the first). */
  count?: boolean;
}
