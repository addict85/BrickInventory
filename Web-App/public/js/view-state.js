// The state a module keeps between calls (page counters, timers, what is loaded) lives in one object
// per module instead of loose `let`s: it is visible in one place, and biome/view-state.grit keeps new
// module-level `let`s out. Shared state stays in state.js. Nothing here survives an account switch:
// a login of another account reloads the page (session.js, previousAccount).

/**
 * @template {object} T
 * @param {() => T} initial the fresh state
 * @returns {T}
 */
export function viewState(initial) {
  return initial();
}
