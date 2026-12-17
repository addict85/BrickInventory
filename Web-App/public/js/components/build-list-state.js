// The build list of this page visit, shared by build-list.js and build-list-export.js.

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
