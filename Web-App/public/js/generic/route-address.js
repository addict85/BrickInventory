// Reads an address into view, set and filters, and the filter fields back into its query; the router decides
// what to do with either.

import { byId, elementById } from './dom.js';
import { FILTER, PARAMS_DE, VIEW, paramFor } from './route-names.js';

/** Values that state in the fields on load: they do not belong in the address. */
const _default = new Map();
/**
 * @param {string} id
 */
export function defaultFor(id) {
  if (!_default.has(id)) {
    const el = byId(id);
    _default.set(id, el instanceof HTMLSelectElement ? (el.options[0]?.value ?? '') : '');
  }
  return _default.get(id);
}

/** Splits `#/path/part?a=b` into view, subpath and filters. */
export function readAddress(hash = location.hash) {
  if (!hash || hash === '#/') return { view: 'gallery', sub: '', set: '', filter: {} };
  const m = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash || '');
  if (!m) return null;
  const parts = m[1].split('/').filter(Boolean).map(decodeURIComponent);
  const filter = Object.fromEntries([...new URLSearchParams(m[2] || '')].map(([k, v]) => [PARAMS_DE[k] ?? k, v]));
  if (parts[0] === 'set' && parts[1]) return { view: 'gallery', set: parts[1], filter: {} };
  const view = VIEW[parts[0]];
  if (!view) return null;
  const set = parts[1] === 'set' && parts[2] ? parts[2] : '';
  return { view, sub: set ? '' : parts[1] || '', set, filter };
}

/**
 * @param {string} view
 */
export function filterOf(view) {
  const q = new URLSearchParams();
  for (const [id, name] of Object.entries(FILTER[view] || {})) {
    const v = elementById(id, HTMLInputElement)?.value?.trim();
    if (v && v !== defaultFor(id)) q.set(paramFor(name), v);
  }
  return q.toString();
}
