import {
  storages,
  setQuantityJoin,
  quantityFrom,
  quantityJoin,
  subsetFrom,
  partsTable,
} from '../../inventory/readPort';
import type { DbInterface } from '../../../db/database';
import { blJoin, blNumberSql, partViewJoin, PART, rbPartsTable } from '../../catalog/readPort';
import { afterKey } from '../../infra/keyset';
import { partsSearch, summarySearch } from './partsHoldings';
import { categoryJoin, categoryLabel, orderColumns, orderSql } from './partsShape';
import type { Page, PartRow, PartsFilter, SortParts } from './partsShape';
export { PARTS_KEY_LENGTH, partsOrder, partsSortKey } from './partsShape';
export type { PartRow, PartsFilter, PartsOrder } from './partsShape';
export { categories, hasUnseenBlNumber, inventoryAsParts, stats, heldColors, usedManualParts } from './partsFacets';
export * from './partsHoldings';

/** Both paths (summary and live) return the same shape, so the UIs don't need to
 * know where the rows came from. */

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
  const search = summarySearch(f, params);
  if (search) cond.push(search);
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

/** A search reads the account's whole stock, no index helps it: the total comes from the page's own read
 * instead of a second one. Null where that does not apply, also for a page without rows: it names no total. */
async function searchPageWithTotal(
  db: DbInterface,
  f: PartsFilter,
  { where, params, cols, order }: { where: string; params: unknown[]; cols: string; order: string },
  s: Page,
) {
  if (!f.search || s.count === false || s.after || s.order === 'category') return null;
  const rows = await db.all<PartRow & { sort_key: string; found: number }>(
    `SELECT ${cols}, part_key AS sort_key, found
       FROM (SELECT user_id, part_key, color_id, COUNT(*) OVER ()::int AS found FROM parts_summary
              WHERE ${where} ORDER BY ${order} LIMIT ${Number(s.size)} OFFSET ${Number(s.offset)}) hit
       JOIN parts_summary USING (user_id, part_key, color_id)
      ORDER BY ${order}`,
    params,
  );
  const total = rows[0]?.found;
  return total === undefined ? null : { total, rows: rows.map(({ found: _found, ...row }) => row) };
}

/** Orders whose first column is the group's smallest text: only for them pageBound() holds. */
const BOUNDED: Partial<Record<Page['order'], string>> = { color: 'color_name', name: 'part_name' };

/** The value of the first sort column up to which the first [n] groups lie, or null where nothing bounds them. An
 * account holds a group once, so its first n rows are n groups, and each sorts by its smallest value: none of the
 * household's first n groups lies past the n-th value of any one account. */
async function pageBound(
  db: DbInterface,
  column: string | undefined,
  w: { where: string; params: unknown[] },
  n: number,
): Promise<string | null> {
  if (!column) return null;
  const r = await db.get<{ bound: string | null }>(
    `SELECT MIN(b) AS bound FROM unnest($1::int[]) AS account CROSS JOIN LATERAL
       (SELECT ${column} AS b FROM parts_summary WHERE user_id = account AND ${w.where}
         ORDER BY ${column} LIMIT 1 OFFSET ${n - 1}) nth`,
    w.params,
  );
  return r?.bound ?? null;
}

/** The household's page: the groups are ordered by their sort columns alone, for a page near the start only those
 * that can be on it, and the other columns are read for the page's rows only. Summing up every group in full sorts
 * a whole household to disk. A search reads the whole stock each time, so it stays with one read that counts too. */
async function householdPage(db: DbInterface, w: { where: string; params: unknown[]; search: boolean }, s: Page) {
  const byCategory = s.order === 'category';
  const category = `MIN(${categoryLabel('category_name', 'o')})`;
  const columns = orderColumns(s.order, summaryOrder(true, category));
  const params = [...w.params];
  const having = s.after ? ` HAVING ${afterKey(columns, s.after, params)}` : '';
  const first = s.after || w.search ? undefined : BOUNDED[s.order];
  const bound = await pageBound(db, first, w, Number(s.offset) + Number(s.size));
  // By group, not by row: a row past the bound may still hold its group's smallest value of a later column.
  const candidates =
    bound === null
      ? ''
      : ` AND (part_key, color_id) IN (SELECT part_key, color_id FROM parts_summary
                WHERE ${w.where} AND ${first} <= $${params.push(bound)})`;
  const keys = columns.map((c, i) => `${c.sql} AS o${i}`).join(', ');
  const order = columns.map((c, i) => `o${i} ${c.descending ? 'DESC' : 'ASC'}`).join(', ');
  // Only a read of all groups can count them on the way.
  const counts = bound === null && !s.after && s.count !== false;
  const rows = await db.all<PartRow & { sort_key: string; found: number | null }>(
    `SELECT ${summaryColumns(true, !!s.withSets)}, part_key AS sort_key,
            found${byCategory ? ', o0 AS category_label' : ''}
       FROM (SELECT part_key, color_id, ${keys}, ${counts ? 'COUNT(*) OVER ()::int' : 'NULL::int'} AS found FROM parts_summary
             ${byCategory ? categoryJoin('category_name', 'part_number', 'o') : ''}
              WHERE ${w.where}${candidates} GROUP BY part_key, color_id${having}
              ORDER BY ${orderSql(columns)} LIMIT ${Number(s.size)} OFFSET ${s.after ? 0 : Number(s.offset)}) page
       JOIN parts_summary USING (part_key, color_id)
      WHERE ${w.where}
      GROUP BY part_key, color_id, found, ${columns.map((_, i) => `o${i}`).join(', ')}
      ORDER BY ${order}`,
    params,
  );
  const total =
    s.count === false ? null : (rows[0]?.found ?? (await summaryCount(db, w.where, w.params, true))?.c ?? null);
  return { total, rows: rows.map(({ found: _found, ...row }) => row) };
}

export async function pageFromSummary(db: DbInterface, uids: number[], f: PartsFilter, s: Page) {
  const { where, params } = summaryWhere(uids, f);
  if (uids.length > 1) return householdPage(db, { where, params, search: !!f.search }, s);
  const cols = summaryColumns(false, !!s.withSets);
  const byCategory = s.order === 'category';
  const category = categoryLabel('category_name', 'o');
  const columns = orderColumns(s.order, summaryOrder(false, category));
  const pageParams = [...params];
  const after = s.after ? ` AND ${afterKey(columns, s.after, pageParams)}` : '';
  const found = await searchPageWithTotal(db, f, { where, params, cols, order: orderSql(columns) }, s);
  if (found) return found;
  const [count, rows] = await Promise.all([
    s.count === false ? null : summaryCount(db, where, params, false),
    db.all<PartRow & { sort_key: string }>(
      `SELECT ${cols}, part_key AS sort_key${byCategory ? `, ${category} AS category_label` : ''} FROM parts_summary
        ${byCategory ? categoryJoin('category_name', 'part_number', 'o') : ''}
        WHERE ${where}${after}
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
  // Storage as its own filter, by name, from the stock location view (lo).
  if (f.storage) {
    where += ` AND lo.name = $${pi++}`;
    params.push(String(f.storage));
  }
  const search = partsSearch(f, params, 'p.part_number', PART.name, blNumberSql('p.part_number'));
  if (search) where += ` AND ${search}`;
  return { where, params };
}

/** With a set filter, no set-count multiplier, because that is about the parts OF a set. */
export async function pageLive(db: DbInterface, uids: number[], f: PartsFilter, s: Page) {
  const { where, params } = partsWhere(uids, f);
  // ::int: total_quantity's JSON type must not depend on the branch.
  const qtyExpr = f.set_number
    ? `SUM(${subsetFrom('p', 'part')})::int`
    : `SUM(${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)})::int`;
  const joinClause =
    (f.set_number ? `FROM ${partsTable()} p` : `FROM ${partsTable()} p ${setQuantityJoin('p', 'sm', '= ANY($1)')}`) +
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
