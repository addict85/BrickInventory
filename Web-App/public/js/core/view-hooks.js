// Hooks a view registers for open, reset, reload and leave; the navigation calls them by name and
// imports no view. Several modules may add to one view.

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

/** `reload` falls back to `open`. A view whose part is not loaded runs its hooks once it arrives;
 * leaving or resetting never loads it.
 * @param {string} view @param {Hook} hook @returns {boolean} whether the view knew the hook */
export function runView(view, hook) {
  const fns = hooksOf(view, hook);
  const part = hook === 'open' || hook === 'reload' ? pendingPartOf(view) : undefined;
  // The part brings the view's markup: a hook registered earlier (e.g. the device list in the profile) would
  // find no element yet, so every hook waits for it.
  if (part) {
    loadPart(part).then(
      () => {
        for (const fn of hooksOf(view, hook)) fn();
      },
      e => console.warn('[view-hooks] part not loaded:', part, e),
    );
    return true;
  }
  for (const fn of fns) fn();
  return fns.length > 0;
}
