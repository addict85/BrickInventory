// The Rebrickable color list for choosing a part's color: the add form, the item detail and the
// wanted-XML corrections all pick from it. Loaded once per page, then served from memory.
import { api } from './api.js';
import { viewState } from './view-state.js';

const brickColorsState = viewState(() => ({
  /** @typedef {import('../../frontend-types/contract').BrickColor} BrickColor */
  /** @type {BrickColor[]} */
  brickColors: [],
}));

/** @returns {Promise<BrickColor[]>} empty when the server could not deliver it (asked again next time) */
export async function loadBrickColors() {
  if (brickColorsState.brickColors.length) return brickColorsState.brickColors;
  const d = await api('GET', '/v2/parts/brick-colors');
  if (d.success) brickColorsState.brickColors = d.colors;
  return brickColorsState.brickColors;
}
