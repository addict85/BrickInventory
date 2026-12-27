import {
  storages,
  setHoldings,
  quantityFrom,
  setQuantityJoin,
  subsetFrom,
  quantityJoin,
  minifigsTable,
  minifigAcquisitionsTable,
} from '../../inventory/readPort';
import { blJoin, blNumberSql, minifigViewJoin, MINIFIG } from '../../catalog/readPort';
import type { Row, DbInterface } from '../../../db/database';
import { afterKey, type KeyValue } from '../../infra/keyset';
import { FIG_KEY_COLUMNS } from './minifigsShape';
import { LIKE_ESCAPE as E, containsPattern } from '../../../db/likeSearch';

// One search for both minifig lists; it searches the number shown on the tile.
function minifigSearch(number: string, name: string, pi: number) {
  return `(${number} ILIKE $${pi}${E} OR ${name} ILIKE $${pi}${E})`;
}

/** Groups are counted, or a minifig from five sets would count five times. */
export async function groupedMinifigs(
  db: DbInterface,
  uids: number[],
  f: {
    search?: string | null;
    source?: string | null;
    setNumber: string | null;
    /** Only these groups (LOWER(TRIM(fig_number))), for the list of changes. */
    keys?: string[] | null;
    /** `whole`: the limit only stops an endless list, it does not pick a page out of it. */
    page: { size: number; offset: number; whole?: boolean } | null;
    /** With a page: count the groups beside it (default). */
    count?: boolean;
    /** Keyset: continue after this sort key instead of skipping `offset` groups. */
    after?: KeyValue[] | null;
  },
) {
  const { search, source } = f;
  const params: unknown[] = [uids];
  let pi = 2;
  let where = 'm.user_id = ANY($1)';
  if (f.setNumber) {
    where += ` AND m.set_number = $${pi++}`;
    params.push(f.setNumber);
  }
  if (f.keys) {
    where += ` AND LOWER(TRIM(m.fig_number)) = ANY($${pi++})`;
    params.push(f.keys);
  }
  if (source === 'set') where += " AND m.source = 'set'";
  if (source === 'manual') where += " AND m.source = 'manual'";
  if (search) {
    // The minifig's name sits in the catalog; minifigViewJoin follows every
    // query that uses this condition.
    where += ` AND ${minifigSearch('m.fig_number', MINIFIG.name, pi)}`;
    params.push(containsPattern(search));
    pi++;
  }
  const figParams = [...params];
  const having = f.after ? ` HAVING ${afterKey(FIG_KEY_COLUMNS, f.after, figParams)}` : '';
  let figLimit = '';
  if (f.page) {
    figParams.push(f.page.size, f.after ? 0 : f.page.offset);
    figLimit = ` LIMIT $${figParams.length - 1} OFFSET $${figParams.length}`;
  }
  // The page's groups first, over the name alone: quantities, purchases, places and sets are then joined for
  // the figures shown, not for the whole collection.
  let pageCte = '';
  let pageJoin = '';
  const pageFirst = !!f.page && !f.page.whole;
  if (pageFirst) {
    pageCte = `WITH page AS MATERIALIZED (
      SELECT LOWER(TRIM(m.fig_number)) AS fig_key, m.source
        FROM ${minifigsTable()} m
        ${minifigViewJoin('m.user_id', 'm.fig_number')}
       WHERE ${where}
       GROUP BY LOWER(TRIM(m.fig_number)), m.source${having}
       ORDER BY MAX(${MINIFIG.name}) ASC, LOWER(TRIM(m.fig_number)) ASC, m.source ASC${figLimit})`;
    pageJoin = `JOIN page ON page.fig_key = LOWER(TRIM(m.fig_number)) AND page.source IS NOT DISTINCT FROM m.source`;
  }
  // The count needs no join on sets.
  const figCount =
    f.page && f.count !== false
      ? await db.get<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM (
         SELECT 1 FROM ${minifigsTable()} m
         ${minifigViewJoin('m.user_id', 'm.fig_number')}
         WHERE ${where} GROUP BY LOWER(TRIM(m.fig_number)), m.source) g`,
          params,
        )
      : null;

  const figs = await db.all<
    Row<{
      id: number;
      fig_key: string;
      owner_ids: number[] | null;
      fig_number: string;
      fig_name: string | null;
      quantity: number;
      image_url: string | null;
      image_local: string | null;
      source: string;
      unit_price: number | null;
      set_number: string | null;
      total_quantity: number;
      in_sets: string | null;
      storage: string | null;
      set_added_at: Date | null;
    }>
  >(
    `${pageCte}
    SELECT MIN(m.id) AS id,
           LOWER(TRIM(m.fig_number)) AS fig_key,
           -- Owners of the GROUP: the row sums the minifig across every account
           -- and no longer has a single user_id.
           array_agg(DISTINCT m.user_id) AS owner_ids,
           MIN(TRIM(m.fig_number)) AS fig_number,
           -- MAX, because the group merges several spellings of the same number.
           MAX(${MINIFIG.name}) AS fig_name,
           -- Manually the sum of acquisitions, from a set the catalog count.
           SUM(${subsetFrom('m', 'fig')})::int AS quantity,
           MAX(${MINIFIG.image}) AS image_url,
           MAX(${MINIFIG.imageFile}) AS image_local,
           m.source,
           -- Price from the latest acquisition; MAX, because the group merges
           -- several spellings of the same number.
           MAX(latest.unit_price) AS unit_price,
           MIN(m.set_number) AS set_number,
           -- The set's quantity as a factor; 1 without an acquisition, so a
           -- manual minifig simply counts.
           SUM(${subsetFrom('m', 'fig')} * ${quantityFrom('sm', 1)})::int AS total_quantity,
           STRING_AGG(DISTINCT m.set_number, ',') FILTER (WHERE m.set_number IS NOT NULL) AS in_sets,
           -- Storage location of the GROUP: if the minifig sits in two places, both show.
           NULLIF(STRING_AGG(DISTINCT lo.name, ', '), '') AS storage,
           MAX(s.added_at) AS set_added_at
    FROM ${minifigsTable()} m
    ${pageJoin}
    ${setQuantityJoin('m', 'sm', '= ANY($1)')}
    ${quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
    -- The sets row only for added_at; the quantity comes from setQuantityJoin().
    LEFT JOIN ${setHoldings()} s ON s.user_id = m.user_id AND s.set_number = m.set_number
    -- LEFT JOIN, so a minifig without a location doesn't fall out of the list.
    LEFT JOIN ${storages()} lo ON lo.id = m.storage_id
    -- Over the primary key, so at most one row per match.
    ${minifigViewJoin('m.user_id', 'm.fig_number')}
    -- The latest acquisition per minifig — same ordering as latestSql in
    -- routes/api/acquisitions.ts, so "latest price" and "latest
    -- acquisition" mean the same thing.
    LEFT JOIN LATERAL (
      SELECT a.unit_price
        FROM ${minifigAcquisitionsTable()} a
       WHERE a.user_id = m.user_id AND a.fig_number = m.fig_number
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1
    ) latest ON TRUE
    WHERE ${where}
    -- LOWER(TRIM(...)): import paths (Rebrickable API vs. CSV catalog) can
    -- return the same minifig number with whitespace/case variants — those
    -- would otherwise silently defeat the grouping.
    GROUP BY LOWER(TRIM(m.fig_number)), m.source${pageFirst ? '' : having}
    ORDER BY MAX(${MINIFIG.name}) ASC, LOWER(TRIM(m.fig_number)) ASC, m.source ASC${pageFirst ? '' : figLimit}`,
    figParams,
  );
  return { figCount, figs };
}

export async function manualMinifigsList(
  db: DbInterface,
  uids: number[],
  search: string | null | undefined,
  page: { size: number; offset: number } | null,
  figNumber: string | null = null,
) {
  const params: unknown[] = [uids];
  // Placeholders before LIMIT/OFFSET.
  let searchSql = '';
  if (figNumber !== null) {
    params.push(figNumber);
    searchSql += ` AND m.fig_number = $${params.length}`;
  }
  if (search) {
    params.push(containsPattern(search));
    searchSql = ` AND ${minifigSearch('m.fig_number', MINIFIG.name, params.length)}`;
  }
  let limit = '';
  if (page) {
    params.push(page.size, page.offset);
    limit = ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
  }
  const figs = await db.all<{
    id: number;
    user_id: number;
    set_number: string | null;
    fig_number: string;
    bl_fig_number: string | null;
    quantity: number;
    source: string;
    storage_id: number | null;
    unit_price: number | null;
    purchase_price: number;
    condition: string;
    fig_name: string | null;
    image_url: string | null;
    image_local: string | null;
    storage: string | null;
    version: string;
  }>(
    // Name and image: verified from the catalog, else the account's own entry.
    `SELECT m.id, m.user_id, m.set_number, m.fig_number,
            -- The BrickLink number from the mapping (migration 0037); used to be
            -- m.bl_fig_number, a per-account copy. The outward field name stays.
            ${blNumberSql('m.fig_number', 'blz')} AS bl_fig_number,
            -- The quantity from acquisitions (migration 0038); used to be
            -- m.quantity. This list shows only manual minifigs.
            ${subsetFrom('m', 'fig')} AS quantity,
            m.source, m.storage_id,
            -- Price and condition from the LATEST acquisition (migration 0035).
            -- The two meanings stay distinct, as src/finances/priceRule.ts
            -- spells them out: unit_price is the entered price and may be
            -- empty, purchase_price is the DISPLAY value and is never empty.
            latest.unit_price,
            COALESCE(latest.unit_price, 0) AS purchase_price,
            COALESCE(latest.condition, 'N') AS condition,
            ${MINIFIG.name} AS fig_name, ${MINIFIG.image} AS image_url, ${MINIFIG.imageFile} AS image_local,
            lo.name AS storage,
            -- Text: the token is opaque to clients and outgrows a 32-bit integer.
            m.version::text AS version
       FROM ${minifigsTable()} m
       ${quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
       ${blJoin('m.fig_number', 'fig', 'm.user_id')}
       ${minifigViewJoin('m.user_id', 'm.fig_number')}
       LEFT JOIN ${storages()} lo ON lo.id = m.storage_id
       LEFT JOIN LATERAL (
         SELECT a.unit_price, a.condition
           FROM ${minifigAcquisitionsTable()} a
          WHERE a.user_id = m.user_id AND a.fig_number = m.fig_number
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 1
       ) latest ON TRUE
      WHERE m.user_id = ANY($1) AND m.source = 'manual'${searchSql}
      -- The id last: in the household two accounts can own the same figure.
      ORDER BY ${MINIFIG.name} ASC, m.fig_number ASC, m.id ASC${limit}`,
    params,
  );
  return figs;
}

export function conditionCountsOfManualMinifigs(db: DbInterface, uids: number[]) {
  return db.all<{ fkey: string; acq_count: number; used_count: number }>(
    `SELECT LOWER(TRIM(a.fig_number)) AS fkey,
            COUNT(*)::int AS acq_count,
            COUNT(*) FILTER (WHERE a.condition = 'U')::int AS used_count
     FROM ${minifigAcquisitionsTable()} a
     WHERE a.user_id = ANY($1)
     GROUP BY LOWER(TRIM(a.fig_number))`,
    [uids],
  );
}

export function minifigStats(db: DbInterface, uids: number[]) {
  return db.get<{ types: number; total_quantity: number; manual: number }>(
    `
    SELECT COUNT(*)::int AS types,
           COALESCE(SUM(g.quantity), 0)::int AS total_quantity,
           COUNT(*) FILTER (WHERE g.source = 'manual')::int AS manual
      FROM (
        SELECT m.source, SUM(${subsetFrom('m', 'fig')} * ${quantityFrom('sm', 1)}) AS quantity
          FROM ${minifigsTable()} m
          ${setQuantityJoin('m', 'sm', '= ANY($1)')}
          ${quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
         WHERE m.user_id = ANY($1)
         GROUP BY LOWER(TRIM(m.fig_number)), m.source
      ) g`,
    [uids],
  );
}
