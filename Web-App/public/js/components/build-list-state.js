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
  /** Whether the last reading brought every parts and minifigure list whole. */
  complete: false,
  /** What a row's "available" starts with; null: 0. @type {((p: PlPart) => number) | null} */
  presentOf: null,
  /** Whether a changed row is saved (build-list-set.js): then the field is locked without a connection. */
  autosave: false,
};

/** Names a row in the table and in what is stored. @param {PlPart} p */
export const partKey = p => `${p.part_number}__${p.color_id || 0}`;

/** What a row still lacks. A negative amount counts as nothing there: taken as it stands it would raise
 * the shortfall above what the set needs, and too much would be stored and ordered.
 * @param {HTMLInputElement} el the row's "available" field */
export function shortfallOf(el) {
  const have = Math.max(0, parseInt(el.value, 10) || 0);
  return Math.max(0, (parseInt(el.dataset.need ?? '', 10) || 0) - have);
}
