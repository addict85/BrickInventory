// The state a module keeps between calls (page counters, timers, what is loaded) lives in one object
// per module instead of loose `let`s: it is visible in one place, a view can start over with reset(),
// and biome/view-state.grit keeps new module-level `let`s out. Shared state stays in state.js.

/**
 * @template {object} T
 * @param {() => T} initial the fresh state; reset() applies it again
 * @returns {T & { reset(): void }}
 */
export function viewState(initial) {
  const state = initial();
  Object.defineProperty(state, 'reset', { value: () => Object.assign(state, initial()), enumerable: false });
  return /** @type {T & { reset(): void }} */ (state);
}
