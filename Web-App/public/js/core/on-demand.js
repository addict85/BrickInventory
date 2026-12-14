// Parts of the UI that most sessions never open (administration, setup, vouchers, barcode camera) load on
// first use: esbuild puts each import() into its own chunk. Only the entry (main.js) names the
// modules; views and actions ask for a part by name, so no lower module imports a view.

/** @type {Map<string, () => Promise<unknown>>} */
const _loaders = new Map();
/** @type {Map<string, Promise<void>>} */
const _loading = new Map();
/** @type {Set<string>} */
const _loaded = new Set();
/** @type {Map<string, string>} view → part */
const _views = new Map();
/** @type {Map<string, string>} action → part */
const _actions = new Map();

/**
 * @param {string} name
 * @param {() => Promise<unknown>} load
 * @param {string[]} [views] views whose opening needs the part
 * @param {string[]} [actions] handlers the part registers: their first use loads only this part
 */
export function registerPart(name, load, views = [], actions = []) {
  _loaders.set(name, load);
  for (const v of views) _views.set(v, name);
  for (const a of actions) _actions.set(a, name);
}

/** The part that registers a handler, undefined if none says so. @param {string} action */
export function partOfAction(action) {
  return _actions.get(action);
}

/**
 * Loads a part once; a failed load (network, a deploy replaced the chunk) is tried again next time.
 * @param {string} name
 * @returns {Promise<void>}
 */
export function loadPart(name) {
  const running = _loading.get(name);
  if (running) return running;
  const load = _loaders.get(name);
  const p = (load ? load() : Promise.resolve()).then(
    () => {
      _loaded.add(name);
    },
    e => {
      _loading.delete(name);
      throw e;
    },
  );
  _loading.set(name, p);
  return p;
}

/** The part a view still waits for, undefined once it is there. @param {string} view */
export function pendingPartOf(view) {
  const name = _views.get(view);
  return name && !_loaded.has(name) ? name : undefined;
}

/** Resolves when the view's part is loaded (at once for a view without one). @param {string} view */
export function viewReady(view) {
  const name = pendingPartOf(view);
  return name ? loadPart(name) : Promise.resolve();
}

/** Every part: the dispatcher's last resort for a handler name it does not know yet. */
export function loadAllParts() {
  return Promise.all([..._loaders.keys()].map(loadPart)).then(() => undefined);
}

/** Whether any part is still missing. */
export function partsPending() {
  return [..._loaders.keys()].some(n => !_loaded.has(n));
}
