// The parts of a parts list: a set's parts and figures merged into the list, with BrickLink colours and a summary.

/** @typedef {import('../../components/build-list-state.js').PlPart} PlPart */

import { tText } from '../../../i18n.js';
import { counted } from '../../generic/format.js';
import { esc } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { buildList } from '../../components/build-list-state.js';

/** Why a list could not be read: no connection, no Rebrickable key on the server, or anything else.
 * @typedef {'offline' | 'key' | 'error'} PlFailure */

/** Merged by Rebrickable number like the inventory query; by BrickLink number mold variants counted twice.
 * @param {Record<string, PlPart>} combined @param {string} setNumber @param {Record<string, number>} rbToBlColor
 * @returns {Promise<PlFailure | null>} null when the list was read */
export async function plAddSetParts(combined, setNumber, rbToBlColor) {
  const d = await api('GET', `/v2/sets/${encodeURIComponent(setNumber)}/parts-list`);
  if (!d.success) return failureOf(d);
  for (const p of d.parts || []) {
    const key = `${p.part_number}|${p.color_id || 0}`;
    const quantity = parseInt(String(p.total_quantity || 1), 10);
    if (combined[key]) combined[key].quantity += quantity;
    else combined[key] = plPartOf(p, quantity, rbToBlColor);
  }
  // A disrupted source answers with an empty list and names the error.
  return d.error ? failureOf(d) : null;
}

/** @param {{ networkError?: boolean, code?: unknown }} d @returns {PlFailure} */
function failureOf(d) {
  if (d.networkError) return 'offline';
  return d.code === 'rebrickable_key_missing' ? 'key' : 'error';
}

/** A row of the catalog's parts list as the build list shows it, with stand-ins for its gaps.
 * @param {import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/sets/{set_number}/parts-list'>['parts'][number]} p
 * @param {number} quantity @param {Record<string, number>} rbToBlColor @returns {PlPart} */
const plPartOf = (p, quantity, rbToBlColor) => ({
  part_number: p.part_number,
  bl_part_number: p.bl_part_number || p.part_number,
  part_name: p.part_name || p.part_number,
  color_name: p.color_name || '—',
  color_hex: p.color_hex || null,
  color_id: p.color_id || 0,
  bl_color_id: p.bl_color_id ?? rbToBlColor[p.color_id] ?? null,
  quantity,
  image_local: null,
  image_url: p.image_url || null,
});

/** @param {Record<string, PlPart>} combined @param {string} setNumber
 * @returns {Promise<boolean>} false when the figures could not be read */
export async function plAddSetFigs(combined, setNumber) {
  const dm = await api('GET', `/v2/sets/${encodeURIComponent(setNumber)}/minifigs-list`);
  if (!dm?.success) return false;
  for (const f of dm.figs || []) {
    const figQty = parseInt(String(f.quantity || 1), 10);
    const key = `fig:${esc(f.fig_number)}`;
    if (combined[key]) {
      combined[key].quantity += figQty;
      continue;
    }
    combined[key] = {
      part_number: f.fig_number,
      bl_part_number: f.fig_number,
      part_name: f.fig_name || f.fig_number,
      color_name: tText('detail.minifigs'),
      color_hex: 'f5a800',
      color_id: 0,
      quantity: figQty,
      image_url: f.image_url || null,
      is_fig: true,
    };
  }
  return !('error' in dm && dm.error);
}

/** The RB→BL color mapping from the server (rb_colors.bl_color_id); without it the BL color stays open. */
export async function plColorMap() {
  try {
    const cm = await api('GET', '/v2/parts/bl-color-map');
    // The values are color numbers; the contract only names the map as open (Record<string, unknown>).
    if (cm?.success) return /** @type {Record<string, number>} */ (cm.map);
  } catch (_) {}
  return /** @type {Record<string, number>} */ ({});
}

/** @param {number} errors @param {{ set_number: string }[]} known @param {{ set_number: string }[]} unknown */
export function plSummary(errors, known, unknown) {
  const parts = counted(
    'common.n_parts',
    (buildList.parts || []).reduce((s, x) => s + (Number(x.quantity) || 0), 0),
  );
  return (
    `${tText('pl.summary_parts', { n: (buildList.parts || []).length, parts })} ${tText('pl.summary_sets', { n: known.length })}` +
    (errors ? ` (${tText('monitor.errors_n', { n: errors })})` : '') +
    (unknown.length
      ? ` · ${tText('pl.unknown_n', { n: unknown.length, numbers: unknown.map(s => s.set_number).join(', ') })}`
      : '')
  );
}
