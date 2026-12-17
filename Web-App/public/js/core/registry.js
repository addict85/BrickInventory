// In ES modules functions do not live on window; data-click="name" therefore finds its handler here. A
// typo in the name is thus noticed in the test instead of only when clicking.
import { html } from './escaping.js';
import { adoptStaticMarkup, isStaticMarkup } from './static-markup.js';

/** name → function. Filled by the individual modules. */
const _actions = new Map();

/**
 * The shorthand `registerActions({ loadGallery })` keeps key and name together; the build checks every name.
 * @param {Record<string, Function>} map
 */
export function registerActions(map) {
  for (const [name, fn] of Object.entries(map)) {
    if (typeof fn !== 'function') {
      console.warn('[actions] not a function:', name);
      continue;
    }
    if (_actions.has(name)) console.warn('[actions] handler registered twice:', name);
    _actions.set(name, fn);
  }
}

/** No fallback to window: injected markup could call any global (open, print …).
 * @param {string} name
 * @returns {Function|null} */
export function resolveAction(name) {
  const fn = _actions.get(name);
  return typeof fn === 'function' ? fn : null;
}

// Random marker per page load. Dangerous actions only run from elements that were already in the markup at load
// or whose template carries genuine(); injected HTML does not know the marker.
const _brand =
  typeof crypto !== 'undefined' && crypto.getRandomValues
    ? [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('')
    : String(Math.random()).slice(2);
if (typeof document !== 'undefined') adoptStaticMarkup(document);

/** Attribute for templates that trigger a dangerous action. */
export function genuine() {
  return html` data-genuine="${_brand}"`;
}

/** @param {Element} el  the element with the data-* attribute */
export function isTrusted(el) {
  return isStaticMarkup(el) || el.getAttribute('data-genuine') === _brand;
}

/** All registered names. @internal for tests and debugging */
export function actionNames() {
  return [..._actions.keys()].sort();
}
