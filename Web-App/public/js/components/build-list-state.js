// The build list (Bauliste) of this page visit: chosen sets, the generated parts list and the
// Rebrickable → BrickLink color map. Shared by the list view (build-list.js) and its exports
// (build-list-export.js); it lives only until the page is left.

/**
 * @typedef {{ set_number: string, name: string, unknown?: boolean }} PlSet
 * @typedef {{ part_number: string, bl_part_number: string, part_name: string, color_name: string, color_hex: string | null,
 *   color_id: number, bl_color_id?: number | null, quantity: number, image_local?: string | null, image_url: string | null, is_fig?: boolean }} PlPart
 * @typedef {{ type: string, part: string, color: number | null, colorName?: string, qty: number }} MissingPart
 */

export const buildList = {
  /** @type {PlSet[]} */
  sets: [],
  /** @type {PlPart[] | null} */
  parts: null,
  /** @type {Record<string, number>} */
  rbToBl: {},
};
