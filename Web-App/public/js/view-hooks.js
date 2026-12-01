// What a view does when the navigation opens it, clears its filters, reloads it (account or
// storage filter, language) or leaves it. The views register their hooks when loaded; the
// navigation calls them by name and imports no view (.dependency-cruiser.cjs ui-view-to-view).
// Several modules may add to one view (the parts tab loads its list and the color list).

/** @typedef {'open' | 'reset' | 'reload' | 'leave'} Hook */
/** @typedef {Partial<Record<Hook, () => unknown>>} Hooks */

/** @type {Map<string, Partial<Record<Hook, (() => unknown)[]>>>} */
const _views = new Map();

/** @param {string} view @param {Hooks} hooks */
export function registerView(view, hooks) {
  const entry = _views.get(view) ?? {};
  for (const [hook, fn] of /** @type {[Hook, () => unknown][]} */ (Object.entries(hooks))) {
    entry[hook] = [...(entry[hook] ?? []), fn];
  }
  _views.set(view, entry);
}

/** Runs every function of the hook; `reload` falls back to `open` for views without one.
 * @param {string} view @param {Hook} hook @returns {boolean} whether the view knew the hook */
export function runView(view, hook) {
  const entry = _views.get(view);
  const fns = entry?.[hook] ?? (hook === 'reload' ? entry?.open : undefined);
  if (!fns) return false;
  for (const fn of fns) fn();
  return true;
}
