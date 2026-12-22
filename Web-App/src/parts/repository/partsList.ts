import {
  storages,
  setQuantityJoin,
  quantityFrom,
  quantityJoin,
  subsetFrom,
  partsTable,
  partAcquisitionsTable,
} from '../../inventory/readPort';
import type { DbInterface, Hit } from '../../../db/database';
import {
  blJoin,
  blNumberSql,
  partViewJoin,
  PART,
  rbPartCategoriesTable,
  rbPartsTable,
  rbInventoryPartsTable,
  rbColorsTable,
  blMappingTable,
} from '../../catalog/readPort';
import { containsPattern } from '../../../db/likeSearch';
import { afterKey, type KeyColumn, type KeyValue } from '../../infra/keyset';
import { partsSearch } from './partsHoldings';
export * from './partsHoldings';

/** Both paths (summary and live) return the same shape, so the UIs don't need to
 * know where the rows came from. */

export interface PartsFilter {
  color?: string | null;
  category?: string | number | null;
  search?: string | null;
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
type SortParts = { color: string; name: string; quantity: string; category: string; number: [string, string] };
/** The number keys last make the order unique: stable pages, and a keyset can continue after any row. */
function orderColumns(o: PartsOrder, sp: SortParts): KeyColumn[] {
  const asc = (sql: string): KeyColumn => ({ sql, descending: false });
  const number = sp.number.map(asc);
  if (o === 'name') return [asc(sp.name), asc(sp.color), ...number];
  if (o === 'quantity') return [{ sql: sp.quantity, descending: true }, asc(sp.name), ...number];
  if (o === 'category') return [asc(sp.category), asc(sp.name), ...number];
  return [asc(sp.color), asc(sp.name), ...number];
}

/** A stored category is an id of rb_part_categories or an entered name; a part without one takes the
 * catalog's. `a` prefixes the aliases, so the joins sit beside a query's own. */
const categoryJoin = (column: string, number: string, a = '') => `
      LEFT JOIN ${rbPartCategoriesTable()} ${a}rc
             ON ${a}rc.id = (CASE WHEN ${column} ~ '^[0-9]+$' THEN ${column}::int ELSE NULL END)
      LEFT JOIN ${rbPartsTable()} ${a}rp ON ${a}rp.part_num = ${number}
      LEFT JOIN ${rbPartCategoriesTable()} ${a}rp_cat ON ${a}rp_cat.id = ${a}rp.part_cat_id`;
/** The English name the category filter shows; a bare id without a catalog entry is none. */
const categoryLabel = (column: string, a = '') =>
  `COALESCE(${a}rc.name, ${a}rp_cat.name, CASE WHEN ${column} ~ '^[0-9]+$' THEN NULL ELSE NULLIF(${column}, '') END)`;
const orderSql = (columns: KeyColumn[]) => columns.map(c => `${c.sql} ${c.descending ? 'DESC' : 'ASC'}`).join(', ');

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

export function stockColors(db: DbInterface, uids: number[], fromSummary: boolean) {
  type Color = { color_name: string | null; color_hex: string | null; unique_parts: number; total_quantity: number };
  if (fromSummary)
    return db.all<Color>(
      `
      SELECT ps.color_name, COALESCE(ps.color_hex, rc.rgb) AS color_hex,
             -- DISTINCT on part_key: within a household the same part appears once per account.
             COUNT(DISTINCT ps.part_key)::int AS unique_parts,
             SUM(ps.total_quantity)::int      AS total_quantity
      FROM parts_summary ps
      LEFT JOIN ${rbColorsTable()} rc ON rc.id = ps.color_id
      WHERE ps.user_id = ANY($1)
      GROUP BY ps.color_name, COALESCE(ps.color_hex, rc.rgb)
      ORDER BY total_quantity DESC`,
      [uids],
    );
  return db.all<Color>(
    `
    SELECT ${PART.colorName} AS color_name, COALESCE(${PART.colorHex}, rc.rgb) AS color_hex,
           COUNT(DISTINCT p.part_number)::int AS unique_parts,
           SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)})::int AS total_quantity
    FROM ${partsTable()} p
    ${setQuantityJoin('p', 'sm', '= ANY($1)')}
    ${quantityJoin('p', 'part')}
    ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
    LEFT JOIN ${rbColorsTable()} rc ON rc.id = p.color_id
    WHERE p.user_id = ANY($1) AND COALESCE(p.source,'set') <> 'manual'
    GROUP BY 1, 2 ORDER BY total_quantity DESC`,
    [uids],
  );
}

function summaryWhere(uids: number[], f: PartsFilter) {
  const cond: string[] = ['user_id = ANY($1)'];
  const params: unknown[] = [uids];
  // The filter sends the color name, not the ID — same as the live path.
  if (f.color) {
    cond.push(`color_name = $${params.length + 1}`);
    params.push(f.color);
  }
  if (f.category) {
    // Own category first, else the one from rb_parts. IN instead of EXISTS: the
    // subquery doesn't hang off the row and is built once as a hash table.
    const pi = params.length + 1;
    cond.push(`(category_name = $${pi} OR part_number IN (SELECT rp.part_num FROM ${rbPartsTable()} rp
                 WHERE rp.part_cat_id::text = $${pi}))`);
    params.push(String(f.category));
  }
  if (f.spare === '0' || f.spare === '1') {
    cond.push(`is_spare = $${params.length + 1}`);
    params.push(f.spare === '1');
  }
  if (f.search) {
    cond.push(partsSearch('part_number', 'part_name', 'bl_part_number', params.length + 1));
    params.push(containsPattern(f.search));
  }
  if (f.groups) {
    const gi = params.length + 1;
    cond.push(`(part_key, color_id) IN (SELECT * FROM unnest($${gi}::text[], $${gi + 1}::int[]))`);
    params.push(f.groups.keys, f.groups.colors);
  }
  return { where: cond.join(' AND '), params };
}

function summaryCount(db: DbInterface, where: string, params: unknown[], multi: boolean) {
  return multi
    ? db.get<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM (
              SELECT 1 FROM parts_summary WHERE ${where} GROUP BY part_key, color_id
            ) t`,
        params,
      )
    : db.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM parts_summary WHERE ${where}`, params);
}

/** Across several accounts one row per part and colour, its quantities summed. */
function summaryColumns(multi: boolean, withSets: boolean): string {
  if (!multi)
    return (
      `part_number, bl_part_number, color_id, part_name, color_name, color_hex,
       category_name, image_url, image_local, is_spare, total_quantity::int, storage` + (withSets ? ', in_sets' : '')
    );
  return (
    `MIN(part_number) AS part_number, MIN(bl_part_number) AS bl_part_number, color_id,
       MIN(part_name) AS part_name, MIN(color_name) AS color_name, MIN(color_hex) AS color_hex,
       MIN(category_name) AS category_name, MIN(image_url) AS image_url,
       MIN(image_local) AS image_local, bool_or(is_spare) AS is_spare,
       SUM(total_quantity)::int AS total_quantity,
       NULLIF(STRING_AGG(DISTINCT storage, ', '), '') AS storage` +
    (withSets ? ", STRING_AGG(DISTINCT in_sets, ',') AS in_sets" : '')
  );
}

function summaryOrder(multi: boolean, category: string): SortParts {
  return multi
    ? {
        color: 'MIN(color_name)',
        name: 'MIN(part_name)',
        quantity: 'SUM(total_quantity)',
        category,
        number: ['part_key', 'color_id'],
      }
    : {
        color: 'color_name',
        name: 'part_name',
        quantity: 'total_quantity',
        category,
        number: ['part_key', 'color_id'],
      };
}

export async function pageFromSummary(db: DbInterface, uids: number[], f: PartsFilter, s: Page) {
  const { where, params } = summaryWhere(uids, f);
  const multi = uids.length > 1;
  const cols = summaryColumns(multi, !!s.withSets);
  const groupSql = multi ? ' GROUP BY part_key, color_id' : '';
  const byCategory = s.order === 'category';
  const label = categoryLabel('category_name', 'o');
  const category = multi ? `MIN(${label})` : label;
  const columns = orderColumns(s.order, summaryOrder(multi, category));
  const pageParams = [...params];
  const after = s.after ? afterKey(columns, s.after, pageParams) : null;
  const afterSql = after ? (multi ? ` HAVING ${after}` : ` AND ${after}`) : '';
  const [count, rows] = await Promise.all([
    s.count === false ? null : summaryCount(db, where, params, multi),
    db.all<PartRow & { sort_key: string }>(
      `SELECT ${cols}, part_key AS sort_key${byCategory ? `, ${category} AS category_label` : ''} FROM parts_summary
        ${byCategory ? categoryJoin('category_name', 'part_number', 'o') : ''}
        WHERE ${where}${multi ? '' : afterSql}${groupSql}${multi ? afterSql : ''}
        ORDER BY ${orderSql(columns)} LIMIT ${Number(s.size)} OFFSET ${s.after ? 0 : Number(s.offset)}`,
      pageParams,
    ),
  ]);
  return { total: count?.c ?? null, rows };
}

/** Every transaction below this id has ended and its writes are visible; later ones may still commit. Read
 * before the rows, so a write that commits meanwhile comes again with the next call instead of never. */
export async function changeHorizon(db: DbInterface): Promise<string> {
  const r = await db.get<{ x: string }>('SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x');
  return r?.x ?? '0';
}

/** The summary groups written or removed from [since] on, across the scope's accounts. */
export function changedGroups(db: DbInterface, uids: number[], since: string, limit: number) {
  return db.all<{ part_key: string; color_id: number }>(
    `SELECT part_key, color_id FROM parts_summary WHERE user_id = ANY($1) AND changed_xid >= $2::bigint
     UNION
     SELECT part_key, color_id FROM parts_summary_removed WHERE user_id = ANY($1) AND changed_xid >= $2::bigint
     LIMIT $3`,
    [uids, since, limit],
  );
}

function partsWhere(uids: number[], f: PartsFilter) {
  let where = 'p.user_id = ANY($1)';
  const params: unknown[] = [uids];
  let pi = 2;
  if (f.set_number) {
    where += ` AND p.set_number = $${pi++}`;
    params.push(f.set_number);
  }
  // Color, category and name live in the catalog views (pc/pcc), the spare-part
  // flag in the set list (tm_k from quantityJoin).
  if (f.color) {
    where += ` AND ${PART.colorName} = $${pi++}`;
    params.push(f.color);
  }
  // Category also via rb_parts: Rebrickable's set-parts response often has
  // none, so the filter list shows the resolved ID.
  if (f.category) {
    where += ` AND (${PART.category} = $${pi}
                    OR EXISTS (SELECT 1 FROM ${rbPartsTable()} rp
                                WHERE rp.part_num = p.part_number
                                  AND rp.part_cat_id::text = $${pi}))`;
    pi++;
    params.push(f.category);
  }
  // Spare is a property of the set list; without a row there, there is none.
  if (f.spare === '0') where += ' AND NOT COALESCE(tm_k.is_spare, false)';
  if (f.spare === '1') where += ' AND COALESCE(tm_k.is_spare, false)';
  if (f.withoutManual) where += " AND COALESCE(p.source,'set') <> 'manual'";
  if (f.search) {
    where += ` AND ${partsSearch('p.part_number', PART.name, blNumberSql('p.part_number'), pi)}`;
    params.push(containsPattern(f.search));
    pi++;
  }
  // Storage as its own filter, by name, from the stock location view (lo).
  if (f.storage) {
    where += ` AND lo.name = $${pi++}`;
    params.push(String(f.storage));
  }
  return { where, params, pi };
}

/** With a set filter, no set-count multiplier, because that is about the parts OF a set. */
export async function pageLive(db: DbInterface, uids: number[], f: PartsFilter, s: Page) {
  const { where, params } = partsWhere(uids, f);
  // ::int: total_quantity's JSON type must not depend on the branch.
  const qtyExpr = f.set_number
    ? `SUM(${subsetFrom('p', 'part')})::int`
    : `SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)})::int`;
  const joinClause =
    (f.set_number ? `FROM ${partsTable()} p` : `FROM ${partsTable()} p ${setQuantityJoin('p')}`) +
    ` ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}` +
    ` ${blJoin('p.part_number', 'part', 'p.user_id')}` +
    ` LEFT JOIN ${storages()} lo ON lo.id = p.storage_id` +
    ` ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}`;
  // Same joins as the main query: each hangs off the primary key and doesn't change the count.
  const countSql = `SELECT COUNT(*)::int AS c FROM (
       SELECT 1 ${joinClause} WHERE ${where}
       GROUP BY ${blNumberSql('p.part_number')}, p.color_id
     ) g`;
  const byCategory = s.order === 'category';
  const category = `MIN(${categoryLabel(PART.category, 'o')})`;
  const columns = orderColumns(s.order, {
    color: `MIN(${PART.colorName})`,
    name: `MIN(${PART.name})`,
    quantity: qtyExpr,
    category,
    number: [blNumberSql('p.part_number'), 'p.color_id'],
  });
  const pageParams = [...params];
  const having = s.after ? ` HAVING ${afterKey(columns, s.after, pageParams)}` : '';
  const partsSql = `
    SELECT
      ${blNumberSql('p.part_number')} AS part_number,
      ${blNumberSql('p.part_number')} AS bl_part_number,
      -- The group combines several Rebrickable numbers under the same BrickLink number.
      MIN(${PART.name})      AS part_name,
      p.color_id,
      MIN(${PART.colorName})  AS color_name,
      MIN(${PART.colorHex})  AS color_hex,
      MIN(${PART.category}) AS category_name,${byCategory ? `\n      ${category} AS category_label,` : ''}
      MIN(${PART.image})      AS image_url,
      MIN(${PART.imageFile}) AS image_local,
      bool_or(COALESCE(tm_k.is_spare, false)) AS is_spare,
      -- All storage locations: the same part sits in different bins coming from different sets.
      NULLIF(STRING_AGG(DISTINCT lo.name, ', '), '') AS storage,
      ${qtyExpr}          AS total_quantity${
        s.withSets
          ? `,
      STRING_AGG(DISTINCT p.set_number, ',') AS in_sets`
          : ''
      }
    ${joinClause}${byCategory ? categoryJoin(PART.category, 'p.part_number', 'o') : ''}
    WHERE ${where}
    GROUP BY ${blNumberSql('p.part_number')}, p.color_id${having}
    ORDER BY ${orderSql(columns)} LIMIT $${pageParams.length + 1} OFFSET $${pageParams.length + 2}`;
  const [count, rows] = await Promise.all([
    s.count === false ? null : db.get<{ c: number }>(countSql, params),
    db.all<PartRow>(partsSql, [...pageParams, s.size, s.after ? 0 : s.offset]),
  ]);
  return { total: count?.c ?? null, rows };
}

export function usedManualParts(db: DbInterface, uids: number[]) {
  return db.all<{ pid: string; color_id: number; any_used: number }>(
    `SELECT ${blNumberSql('p.part_number')} AS pid, p.color_id,
            MAX(CASE WHEN pa.condition='U' THEN 1 ELSE 0 END) AS any_used
     FROM ${partsTable()} p
     ${blJoin('p.part_number', 'part', 'p.user_id')}
     JOIN ${partAcquisitionsTable()} pa ON pa.user_id=p.user_id AND pa.part_number=p.part_number AND pa.color_id=p.color_id
     WHERE p.user_id = ANY($1) AND p.source='manual'
     GROUP BY ${blNumberSql('p.part_number')}, p.color_id`,
    [uids],
  );
}

export async function hasUnseenBlNumber(db: DbInterface, uids: number[]): Promise<boolean> {
  return !!(await db.get<Hit>(
    `SELECT 1 FROM ${partsTable()} p
     LEFT JOIN ${blMappingTable()} m ON m.type = 'part' AND m.rb_id = p.part_number
     WHERE p.user_id = ANY($1) AND m.rb_id IS NULL LIMIT 1`,
    [uids],
  ));
}

export function inventoryAsParts(db: DbInterface, inventoryId: number, setNumber: string) {
  return db.all<PartRow>(
    `
        SELECT ip.part_num AS part_number,
               COALESCE(m.bl_id, ip.part_num) AS bl_part_number,
               p.name AS part_name, ip.color_id,
               c.name AS color_name, c.rgb AS color_hex,
               NULL AS category_name,
               p.part_img_url AS image_url, NULL AS image_local,
               ip.is_spare,
               ip.quantity AS total_quantity,
               $2 AS in_sets
        FROM ${rbInventoryPartsTable()} ip
        LEFT JOIN ${rbPartsTable()} p ON p.part_num = ip.part_num
        LEFT JOIN ${rbColorsTable()} c ON c.id = ip.color_id
        LEFT JOIN ${blMappingTable()}  m ON m.type = 'part' AND m.rb_id = ip.part_num
        WHERE ip.inventory_id = $1`,
    [inventoryId, setNumber],
  );
}

export function categories(db: DbInterface, uids: number[], fromSummary: boolean) {
  type Category = { category_name: string | null; label: string | null; unique_parts: number; total_quantity: number };
  // Without a catalog entry a saved name remains ("Bricks"); anything with none shows as ONE unnamed entry.
  const name = (k: string) => categoryLabel(k);
  const key = (k: string) =>
    `CASE WHEN ${name(k)} IS NULL THEN NULL ELSE COALESCE(rc.id::text, rp_cat.id::text, ${k}) END`;
  const groupBy = 'GROUP BY 1, 2 ORDER BY total_quantity DESC';
  if (fromSummary)
    return db.all<Category>(
      `
      SELECT ${key('ps.category_name')}                         AS category_name,
             ${name('ps.category_name')}                                AS label,
             COUNT(DISTINCT ps.part_key)::int AS unique_parts,
             SUM(ps.total_quantity)::int      AS total_quantity
        FROM parts_summary ps
        ${categoryJoin('ps.category_name', 'ps.part_number')}
       WHERE ps.user_id = ANY($1)
      ${groupBy}`,
      [uids],
    );
  return db.all<Category>(
    `
    SELECT ${key(PART.category)}                             AS category_name,
           ${name(PART.category)}                                    AS label,
           COUNT(DISTINCT p.part_number)::int AS unique_parts,
           SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)})::int AS total_quantity
    FROM ${partsTable()} p
    ${setQuantityJoin('p', 'sm', '= ANY($1)')}
    ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
    ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
    ${categoryJoin(PART.category, 'p.part_number')}
    WHERE p.user_id = ANY($1) AND COALESCE(p.source,'set') <> 'manual'
    ${groupBy}`,
    [uids],
  );
}

export async function stats(db: DbInterface, uids: number[], fromSummary: boolean) {
  type Raw = {
    unique_parts: string | number | null;
    unique_colors: string | number | null;
    total_parts: string | number | null;
  };
  // Part types and colors count set parts AND individually logged parts, because the
  // list below shows both. The total stays without individual parts;
  // those are added as manual_parts (breakdown in the tile).
  const r = fromSummary
    ? await db.get<Raw>(
        `
      WITH arten AS (
        SELECT part_number, color_id FROM parts_summary WHERE user_id = ANY($1)
        UNION
        SELECT part_number, color_id FROM ${partsTable()} parts WHERE user_id = ANY($1) AND source = 'manual')
      SELECT (SELECT COUNT(DISTINCT part_number) FROM arten)::int AS unique_parts,
             (SELECT COUNT(DISTINCT color_id) FROM arten)::int    AS unique_colors,
             (SELECT COALESCE(SUM(total_quantity), 0) FROM parts_summary WHERE user_id = ANY($1)) AS total_parts`,
        [uids],
      )
    : await db.get<Raw>(
        `
    SELECT COUNT(DISTINCT p.part_number) AS unique_parts,
           COUNT(DISTINCT p.color_id)    AS unique_colors,
           SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)})
             FILTER (WHERE COALESCE(p.source, 'set') <> 'manual') AS total_parts
    FROM ${partsTable()} p
    ${setQuantityJoin('p', 'sm', '= ANY($1)')}
    ${quantityJoin('p', 'part')}
    WHERE p.user_id = ANY($1)`,
        [uids],
      );
  if (!r) return null;
  // Individually logged parts aren't in the summary; the UI adds them to the
  // total so the collection tab and the parts tab show the same number.
  const individual = await db.get<{ t: string | number | null }>(
    `
    SELECT SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)}) AS t
    FROM ${partsTable()} p
    ${setQuantityJoin('p', 'sm', '= ANY($1)')}
    ${quantityJoin('p', 'part')}
    WHERE p.user_id = ANY($1) AND p.source = 'manual'`,
    [uids],
  );
  const number = (v: string | number | null) => parseInt(String(v ?? 0), 10) || 0;
  return {
    unique_parts: number(r.unique_parts),
    unique_colors: number(r.unique_colors),
    total_parts: number(r.total_parts),
    manual_parts: number(individual?.t ?? null),
  };
}
