// The parts list's side queries: colours and categories to filter by, counts, and the manual parts in use.
import { categoryJoin, categoryLabel, type PartRow } from './partsShape';
import {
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
  rbPartsTable,
  rbInventoryPartsTable,
  rbColorsTable,
  blMappingTable,
} from '../../catalog/readPort';

export function heldColors(db: DbInterface, uids: number[], fromSummary: boolean) {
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
    ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
    ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
    LEFT JOIN ${rbColorsTable()} rc ON rc.id = p.color_id
    WHERE p.user_id = ANY($1) AND COALESCE(p.source,'set') <> 'manual'
    GROUP BY 1, 2 ORDER BY total_quantity DESC`,
    [uids],
  );
}

/** Which of the shown groups (BrickLink number, color) are also held loose, with a used purchase. */
export function usedManualParts(db: DbInterface, uids: number[], shown: { numbers: string[]; colors: number[] }) {
  return db.all<{ pid: string; color_id: number }>(
    `SELECT DISTINCT ${blNumberSql('p.part_number')} AS pid, p.color_id
     FROM ${partsTable()} p
     ${blJoin('p.part_number', 'part', 'p.user_id')}
     JOIN ${partAcquisitionsTable()} pa ON pa.user_id=p.user_id AND pa.part_number=p.part_number AND pa.color_id=p.color_id
     WHERE p.user_id = ANY($1) AND pa.user_id = ANY($1) AND p.source='manual' AND pa.condition='U'
       AND (${blNumberSql('p.part_number')}, p.color_id) IN (SELECT * FROM unnest($2::text[], $3::int[]))`,
    [uids, shown.numbers, shown.colors],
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
  // One pass over the summary for both counts and the total: a household's holds more than a hundred thousand rows.
  const kinds = (column: 'part_number' | 'color_id', byColor: 0 | 1) =>
    `SELECT COUNT(${column})::int FROM (SELECT ${column} FROM held WHERE by_color = ${byColor}
       UNION SELECT ${column} FROM individual) k`;
  const r = fromSummary
    ? await db.get<Raw>(
        `
      WITH held AS MATERIALIZED (
             SELECT GROUPING(part_number) AS by_color, part_number, color_id, SUM(total_quantity) AS quantity
               FROM parts_summary WHERE user_id = ANY($1) GROUP BY GROUPING SETS ((part_number), (color_id))),
           individual AS (
             SELECT DISTINCT part_number, color_id FROM ${partsTable()} parts
              WHERE user_id = ANY($1) AND source = 'manual')
      SELECT (${kinds('part_number', 0)}) AS unique_parts,
             (${kinds('color_id', 1)}) AS unique_colors,
             (SELECT COALESCE(SUM(quantity), 0) FROM held WHERE by_color = 0) AS total_parts`,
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
    ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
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
    ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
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
