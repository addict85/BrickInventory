// What a view does when the navigation opens it, clears its filters, reloads it (account or
// storage filter, language) or leaves it. The views register their hooks when loaded; the
// navigation calls them by name and imports no view (.dependency-cruiser.cjs ui-view-to-view).
// Several modules may add to one view (the parts tab loads its list and the color list).

import { loadPart, pendingPartOf } from './on-demand.js';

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

/** @param {string} view @param {Hook} hook */
function hooksOf(view, hook) {
  const entry = _views.get(view);
  return entry?.[hook] ?? (hook === 'reload' ? entry?.open : undefined) ?? [];
}

/** Runs every function of the hook; `reload` falls back to `open` for views without one. A view
 * whose part is not loaded yet (on-demand.js) runs what is there now and the part's hooks once it
 * arrives; leaving or resetting a view never loads it.
 * @param {string} view @param {Hook} hook @returns {boolean} whether the view knew the hook */
export function runView(view, hook) {
  const fns = hooksOf(view, hook);
  const part = hook === 'open' || hook === 'reload' ? pendingPartOf(view) : undefined;
  if (part) {
    const before = new Set(fns);
    loadPart(part).then(
      () => {
        for (const fn of hooksOf(view, hook)) if (!before.has(fn)) fn();
      },
      e => console.warn('[view-hooks] part not loaded:', part, e),
    );
  }
  for (const fn of fns) fn();
  return fns.length > 0 || !!part;
}
