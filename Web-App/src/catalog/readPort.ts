/** The catalog's published read port. Details as an account sees them (0093): the checked shared
 * value, otherwise the account's own detail; entries of foreign accounts never appear in the shared
 * catalog. Plus the BrickLink mapping (0037, 0094) that repositories of several areas join. */

/** LEFT JOINs pc/pcc (shared) and te/tfe (own details of `account`). */
export function partViewJoin(account: string, number: string, color: string): string {
  return `LEFT JOIN part_catalog pc ON pc.part_number = ${number}
    LEFT JOIN part_color_catalog pcc ON pcc.part_number = ${number} AND pcc.color_id = ${color}
    LEFT JOIN part_custom te ON te.user_id = ${account} AND te.part_number = ${number}
    LEFT JOIN part_color_custom tfe ON tfe.user_id = ${account} AND tfe.part_number = ${number} AND tfe.color_id = ${color}`;
}

export const PART = {
  name: 'COALESCE(pc.part_name, te.part_name)',
  category: 'COALESCE(pc.category_name, te.category_name)',
  colorName: 'COALESCE(pcc.color_name, tfe.color_name)',
  colorHex: 'COALESCE(pcc.color_hex, tfe.color_hex)',
  image: 'COALESCE(pcc.image_url, tfe.image_url)',
  imageFile: 'pcc.image_local',
} as const;

/** LEFT JOINs mc (shared) and fe (own details of `account`). */
export function minifigViewJoin(account: string, number: string): string {
  return `LEFT JOIN minifigs_catalog mc ON mc.fig_number = ${number}
    LEFT JOIN minifig_custom fe ON fe.user_id = ${account} AND fe.fig_number = ${number}`;
}

export const MINIFIG = {
  name: 'COALESCE(mc.fig_name, fe.fig_name)',
  image: 'COALESCE(mc.image_url, fe.image_url)',
  imageFile: 'mc.image_local',
} as const;

/** LEFT JOINs rs/rt: name, year, theme and part count of a set live only in
 * rb_sets (0105); set_catalog adds image and minifig count. Year and part count 0
 * mean "unknown" in the Rebrickable CSV. */
export function setMasterJoin(number: string): string {
  return `LEFT JOIN rb_sets rs ON rs.set_num = ${number}
    LEFT JOIN rb_themes rt ON rt.id = rs.theme_id`;
}

export const SET = {
  name: 'rs.name',
  year: 'NULLIF(rs.year, 0)',
  theme: 'rt.name',
  parts: 'NULLIF(rs.num_parts, 0)',
  // Brickset's count, else the set's figure list (filled by a parts or figure import): without
  // Brickset the detail said "—" next to the figures the Minifiguren tab lists for the same set.
  minifigs: '(COALESCE(c.minifigs, (SELECT SUM(f.quantity)::int FROM set_minifigs f WHERE f.set_number = rs.set_num)))',
} as const;
export type BlKind = 'part' | 'fig' | 'set';

/** LEFT JOIN on the shared mapping and the account's own for `account`
 * (migration 0094); without an account the own one stays empty. `kind` and `account` are
 * column names or fixed values, not parameters. */
export function blJoin(rbColumn: string, kind: BlKind, account: string | null, alias = 'blz'): string {
  return `LEFT JOIN bl_mapping ${alias}
               ON ${alias}.type = '${kind}' AND ${alias}.rb_id = ${rbColumn}
             LEFT JOIN bl_mapping_custom ${alias}_e
               ON ${alias}_e.user_id = ${account ?? 'NULL'} AND ${alias}_e.type = '${kind}' AND ${alias}_e.rb_id = ${rbColumn}`;
}

/** The account's own number before the shared one, otherwise the Rebrickable number. */
export function blNumberSql(rbColumn: string, alias = 'blz'): string {
  return `COALESCE(${alias}_e.bl_id, ${alias}.bl_id, ${rbColumn})`;
}

/** Condition: Rebrickable's CSV lists the set `number` (an SQL expression). */
export const csvListed = (number: string) =>
  `EXISTS (SELECT 1 FROM rb_sets r WHERE r.set_num = ${number} AND r.source = 'csv')`;

/** Shared set rows (src/catalog): set_number, image_url, image_local. */
export const setImages = () => `(SELECT set_number, image_url, image_local FROM set_catalog)`;

/** Rebrickable's set list (src/catalog): set_num, set_img_url. */
export const rebrickableSets = () => `(SELECT set_num, set_img_url FROM rb_sets)`;

/** Counts of the catalog for the administration: shared BrickLink part numbers, Rebrickable's parts
 * and inventory rows. */
export const CATALOG_COUNTS = {
  mappedParts: `SELECT COUNT(*)::int AS c FROM bl_mapping WHERE type='part' AND fetched_at IS NOT NULL`,
  /** Sets, parts and figures: how many have a BOID, how many were never asked for. */
  brickowlNumbers: `SELECT COUNT(*)::int AS total, COUNT(bo_id)::int AS found,
       COUNT(*) FILTER (WHERE bo_id IS NULL AND bo_checked_at IS NULL)::int AS open
       FROM bl_mapping WHERE type <> 'color'`,
  rebrickableParts: `SELECT COUNT(*)::int AS c FROM rb_parts`,
  rebrickableInventoryParts: `SELECT COUNT(*)::int AS c FROM rb_inventory_parts`,
} as const;

/** Query: the CDN address of a local image master ($1), from the catalog rows that point at it; part
 * colors first, figure images are only in minifigs_catalog. For the images below (injected). */
export const CDN_FOR_IMAGE_MASTER = `
  SELECT url FROM (
    (SELECT image_url AS url, 1 AS r FROM part_color_catalog
      WHERE image_local IS NOT NULL AND image_master(image_local) = $1 AND image_url IS NOT NULL LIMIT 1)
    UNION ALL
    (SELECT image_url, 3 FROM minifigs_catalog
      WHERE image_local IS NOT NULL AND image_master(image_local) = $1 AND image_url IS NOT NULL LIMIT 1)
    UNION ALL
    (SELECT image_url, 4 FROM set_catalog
      WHERE image_local IS NOT NULL AND image_master(image_local) = $1 AND image_url IS NOT NULL LIMIT 1)
  ) t ORDER BY r LIMIT 1`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users for the runtime role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** bl_mapping (src/catalog). */
export const blMappingTable = () => 'bl_mapping';

/** bl_mapping_custom (src/catalog). */
export const blMappingCustomTable = () => 'bl_mapping_custom';

/** catalog_cache (src/catalog). */
export const catalogCacheTable = () => 'catalog_cache';

/** minifigs_catalog (src/catalog). */
export const minifigsCatalogTable = () => 'minifigs_catalog';

/** part_catalog (src/catalog). */
export const partCatalogTable = () => 'part_catalog';

/** part_color_catalog (src/catalog). */
export const partColorCatalogTable = () => 'part_color_catalog';

/** rb_colors (src/catalog). */
export const rbColorsTable = () => 'rb_colors';

/** rb_inventories (src/catalog). */
export const rbInventoriesTable = () => 'rb_inventories';

/** rb_inventory_minifigs (src/catalog). */
export const rbInventoryMinifigsTable = () => 'rb_inventory_minifigs';

/** rb_inventory_parts (src/catalog). */
export const rbInventoryPartsTable = () => 'rb_inventory_parts';

/** rb_part_categories (src/catalog). */
export const rbPartCategoriesTable = () => 'rb_part_categories';

/** rb_parts (src/catalog). */
export const rbPartsTable = () => 'rb_parts';

/** rb_sets (src/catalog). */
export const rbSetsTable = () => 'rb_sets';

/** rb_themes (src/catalog). */
export const rbThemesTable = () => 'rb_themes';

/** set_catalog (src/catalog). */
export const setCatalogTable = () => 'set_catalog';

/** set_minifigs (src/catalog). */
export const setMinifigsTable = () => 'set_minifigs';

/** set_parts (src/catalog). */
export const setPartsTable = () => 'set_parts';
