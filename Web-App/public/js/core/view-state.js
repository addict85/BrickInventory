// One state object per module instead of loose `let`s (biome/view-state.grit). An account switch
// reloads the page, so nothing here survives one.

/**
 * @template {object} T
 * @param {() => T} initial the fresh state
 * @returns {T}
 */
export function viewState(initial) {
  return initial();
}
