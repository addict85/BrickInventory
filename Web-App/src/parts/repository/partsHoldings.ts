/** What an account holds of given parts and figures, and its manual parts: the lookups other
 * areas ask, apart from the paged parts list. */
import { LIKE_ESCAPE as E, containsPattern } from '../../../db/likeSearch';
import {
  storages,
  setQuantityJoin,
  quantityFrom,
  quantityJoin,
  subsetFrom,
  minifigsTable,
  partsTable,
  partAcquisitionsTable,
} from '../../inventory/readPort';
import type { DbInterface } from '../../../db/database';
import { blJoin, blNumberSql, partViewJoin, PART } from '../../catalog/readPort';

/** `pi` is the placeholder for `%text%`. */
export function partsSearch(number: string, name: string, blNumber: string, pi: number) {
  return `(${number} ILIKE $${pi}${E} OR ${name} ILIKE $${pi}${E} OR ${blNumber} ILIKE $${pi}${E})`;
}

export interface ManualPart {
  id: number;
  user_id: number;
  part_number: string;
  bl_part_number: string;
  part_name: string | null;
  color_id: number;
  color_name: string | null;
  color_hex: string | null;
  category_name: string | null;
  quantity: number;
  image_url: string | null;
  image_local: string | null;
  unit_price: number | null;
  purchase_price: number;
  source: string;
  condition: string;
  storage: string | null;
  created_at: Date;
  version: string;
}

export function manualParts(
  db: DbInterface,
  uids: number[],
  f: { search?: string | null; storage?: string | null; exact?: { partNumber: string; colorId: number } | undefined },
  page: { size: number; offset: number } | null,
) {
  const params: unknown[] = [uids];
  let filter = '';
  if (f.exact) {
    params.push(f.exact.partNumber, f.exact.colorId);
    filter += ` AND t.part_number = $${params.length - 1} AND t.color_id = $${params.length}`;
  }
  if (f.search) {
    params.push(containsPattern(f.search));
    filter = ` AND ${partsSearch('t.part_number', PART.name, blNumberSql('t.part_number'), params.length)}`;
  }
  if (f.storage) {
    params.push(String(f.storage));
    filter += ` AND lo.name = $${params.length}`;
  }
  let limit = '';
  if (page) {
    params.push(page.size, page.offset);
    limit = ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
  }
  return db.all<ManualPart>(
    `
    SELECT t.id, t.user_id, t.part_number,
           ${blNumberSql('t.part_number')} AS bl_part_number,
           ${PART.name} AS part_name, t.color_id,
           ${PART.colorName} AS color_name, ${PART.colorHex} AS color_hex,
           ${PART.category} AS category_name,
           ${subsetFrom('t', 'part')} AS quantity,
           ${PART.image} AS image_url, ${PART.imageFile} AS image_local,
           -- unit_price is the entered price and may be empty, purchase_price
           -- is the display value (0 means "nothing known"), see src/finances/priceRule.ts.
           latest.unit_price,
           COALESCE(latest.unit_price, 0) AS purchase_price,
           t.source,
           COALESCE(latest.condition, 'N') AS condition,
           lo.name AS storage,
           -- The name stays as-is externally, so UIs and the app read it unchanged.
           t.added_at AS created_at,
           -- Text: the token is opaque to clients and outgrows a 32-bit integer.
           t.version::text AS version
    FROM ${partsTable()} t
    ${quantityJoin('t', 'part', 'tm', '= ANY($1)')}
    ${blJoin('t.part_number', 'part', 't.user_id')}
    ${partViewJoin('t.user_id', 't.part_number', 't.color_id')}
    LEFT JOIN ${storages()} lo ON lo.id = t.storage_id
    -- The latest acquisition: same ordering as everywhere else, otherwise
    -- "latest price" and "latest acquisition" would mean two different things.
    LEFT JOIN LATERAL (
      SELECT a.unit_price, a.condition
        FROM ${partAcquisitionsTable()} a
       WHERE a.user_id = t.user_id AND a.part_number = t.part_number
         AND a.color_id = t.color_id
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1
    ) latest ON TRUE
    WHERE t.user_id = ANY($1) AND t.source = 'manual'${filter}
    ORDER BY ${PART.name} ASC, t.part_number ASC${limit}`,
    params,
  );
}

type Holding = { total: number; loose: number };

/** gesamt includes the set multiplier, lose only from manual acquisitions. */
export function ownedParts(db: DbInterface, uids: number[], numbers: string[], colorIds: number[]) {
  return db.all<Holding & { part_number: string; color_id: number }>(
    `SELECT p.part_number,
            p.color_id,
            COALESCE(SUM(CASE WHEN COALESCE(p.source,'set') = 'manual'
                              THEN ${subsetFrom('p', 'part')}
                              ELSE ${subsetFrom('p', 'part')} * ${quantityFrom('sm', 1)}
                         END), 0)::int                                AS total,
            COALESCE(SUM(CASE WHEN COALESCE(p.source,'set') = 'manual'
                              THEN ${subsetFrom('p', 'part')} ELSE 0 END), 0)::int AS loose
       FROM ${partsTable()} p
       ${setQuantityJoin('p', 'sm', '= ANY($1)')}
       ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
       JOIN unnest($2::text[], $3::int[]) AS g(part_number, color_id)
         ON g.part_number = p.part_number AND g.color_id = p.color_id
      WHERE p.user_id = ANY($1)
      GROUP BY p.part_number, p.color_id`,
    [uids, numbers, colorIds],
  );
}

export function ownedMinifigs(db: DbInterface, uids: number[], numbers: string[]) {
  return db.all<Holding & { part_number: string }>(
    `SELECT m.fig_number                                                AS part_number,
            COALESCE(SUM(CASE WHEN COALESCE(m.source,'set') = 'manual'
                              THEN ${subsetFrom('m', 'fig')}
                              ELSE ${subsetFrom('m', 'fig')} * ${quantityFrom('sm', 1)}
                         END), 0)::int                                  AS total,
            COALESCE(SUM(CASE WHEN COALESCE(m.source,'set') = 'manual'
                              THEN ${subsetFrom('m', 'fig')} ELSE 0 END), 0)::int AS loose
       FROM ${minifigsTable()} m
       ${setQuantityJoin('m', 'sm', '= ANY($1)')}
       ${quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
       JOIN unnest($2::text[]) AS g(fig_number)
         ON g.fig_number = m.fig_number
      WHERE m.user_id = ANY($1)
      GROUP BY m.fig_number`,
    [uids, numbers],
  );
}
