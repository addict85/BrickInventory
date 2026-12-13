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

/** Shared minifig rows (src/catalog): fig_number, image_url, image_local. */
export const minifigImages = () => `(SELECT fig_number, image_url, image_local FROM minifigs_catalog)`;

/** Counts of the catalog for the administration: shared BrickLink part numbers, Rebrickable's parts
 * and inventory rows. */
export const CATALOG_COUNTS = {
  mappedParts: `SELECT COUNT(*)::int AS c FROM bl_mapping WHERE type='part'`,
  rebrickableParts: `SELECT COUNT(*)::int AS c FROM rb_parts`,
  rebrickableInventoryParts: `SELECT COUNT(*)::int AS c FROM rb_inventory_parts`,
} as const;
