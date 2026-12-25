// Rarely used parts load on first use, each import() in its own chunk; only main.js names the modules.
import { loadPartStyles, preloadPartStyles } from './part-styles.js';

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
/** @type {Map<string, string>} target (targets.js) → part */
const _targets = new Map();

/**
 * @param {string} name
 * @param {() => Promise<unknown>} load
 * @param {string[]} [views] views whose opening needs the part
 * @param {string[]} [actions] handlers the part registers: their first use loads only this part
 * @param {string[]} [targets] targets (targets.js) the part registers: a jump there loads it first
 */
export function registerPart(name, load, views = [], actions = [], targets = []) {
  _loaders.set(name, load);
  for (const v of views) _views.set(v, name);
  for (const a of actions) _actions.set(a, name);
  for (const t of targets) _targets.set(t, name);
}

/** The part that registers a target, undefined if none says so. @param {string} target */
export function partOfTarget(target) {
  return _targets.get(target);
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
  loadPartStyles(name);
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

/**
 * Fetches a part's chunks and stylesheets ahead without running them, so that its later loadPart() finds
 * them cached: the signed-in page names each part's chunks in <template id="part-preloads"> (src/profile/indexHtml.ts).
 * @param {string} name
 */
export function preloadPart(name) {
  const template = typeof document === 'undefined' ? null : document.getElementById('part-preloads');
  if (_loading.has(name) || !(template instanceof HTMLTemplateElement)) return;
  preloadPartStyles(name);
  const present = new Set([...document.querySelectorAll('link[rel="modulepreload"]')].map(l => l.getAttribute('href')));
  for (const source of template.content.querySelectorAll('i[data-part]')) {
    if (source.getAttribute('data-part') !== name) continue;
    for (const chunk of (source.textContent ?? '').split(' ')) {
      // Page text becomes a URL: only a bare file name passes, encoded so it can never leave /js/chunks/.
      if (!/^[\w.-]+$/.test(chunk)) continue;
      const href = `/js/chunks/${encodeURIComponent(chunk)}.js`;
      if (present.has(href)) continue;
      present.add(href);
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.href = href;
      document.head.append(link);
    }
  }
}

/** The part a view opens with, undefined for a view without one. @param {string} view */
export function partOfView(view) {
  return _views.get(view);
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
