'use strict';

// Whether a path written with holes can be a request to a route of the contract, and which route fits best.

/** Addresses the server serves outside the contract (the image proxy, routes/imgProxy.ts; as in app-api.json). */
const OUTSIDE_CONTRACT = ['/v2/img-proxy'];

/** @typedef {{ lit: string } | { hole: true }} Token */
/** @typedef {{ method: string, path: string }} Op */
/** @typedef {{ methods: string[], methodArg: number, prefix: string }} Wrapper */

/** Contract operations as {method, path, parts}: path in the contract's `{name}` form. @param {any} doc */
function operations(doc) {
  return Object.entries(doc.paths).flatMap(([p, ops]) =>
    Object.keys(/** @type {object} */ (ops)).map(m => ({ method: m.toUpperCase(), path: p })),
  );
}

/** Route tokens: literal characters and whole `{name}` segments. @param {string} p */
function routeTokens(p) {
  /** @type {(string | null)[]} null is a placeholder */
  const out = [];
  for (const part of p.split(/(\{\w+\})/)) {
    if (/^\{\w+\}$/.test(part)) out.push(null);
    else out.push(...part);
  }
  return out;
}

/**
 * Whether a path written with holes (`${…}`) can be a request to route [r]. As in frontend-types/api.d.ts,
 * a hole only fills a placeholder or trails the whole path (a query or `scopeQuery()`); it never stands in for
 * a literal segment, so `/v2/sets/${sn}` is the set and not `/v2/sets/household-members`.
 * @param {Token[]} written @param {(string | null)[]} r
 */
function matches(written, r) {
  /** @type {(string | { hole: true })[]} */
  const w = written.flatMap(t => ('lit' in t ? /** @type {(string | { hole: true })[]} */ ([...t.lit]) : [t]));
  const memo = new Map();
  /** @param {number} i @param {number} j @param {boolean} inParam @returns {boolean} */
  const go = (i, j, inParam) => {
    const key = `${i},${j},${inParam}`;
    if (memo.has(key)) return memo.get(key);
    const ok = step(i, j);
    memo.set(key, ok);
    return ok;
  };
  /** @param {number} i @param {number} j @returns {boolean} */
  const step = (i, j) => {
    const c = w[i];
    if (j === r.length)
      return i === w.length || c === '?' || (typeof c === 'object' && w.slice(i).every(x => x !== '/'));
    // Inside a placeholder: characters and holes until the segment ends.
    if (r[j] === null) return i < w.length && c !== '/' && c !== '?' && (go(i + 1, j, true) || go(i + 1, j + 1, false));
    if (typeof c === 'object') return false;
    return i < w.length && c === r[j] && go(i + 1, j + 1, false);
  };
  return go(0, 0, false);
}

/** Per method the routes with the fewest placeholders: the server tries literal routes first
 * (src/contract/index.ts), so `/v2/sets/add-stream` is that route and not the set `add-stream`.
 * @template {{ method: string, path: string }} O @param {O[]} hits */
function mostSpecific(hits) {
  const open = (/** @type {O} */ o) => (o.path.match(/\{/g) ?? []).length;
  return hits.filter(o => !hits.some(x => x.method === o.method && open(x) < open(o)));
}

/** The written path from its first `/v2/` on (`/api` is the transport's), or null for other text. @param {Token[]} spelled */
function fromApi(spelled) {
  /** @type {Token[]} adjacent texts as one, so a prefix (`/v2` + `/share/open`) reads as the whole path */
  const tokens = [];
  for (const t of spelled) {
    const last = tokens[tokens.length - 1];
    if ('lit' in t && last && 'lit' in last) tokens[tokens.length - 1] = { lit: last.lit + t.lit };
    else tokens.push(t);
  }
  const at = tokens.findIndex(t => 'lit' in t && (t.lit.startsWith('/v2/') || t.lit.includes('/api/v2/')));
  if (at < 0) return null;
  const first = /** @type {{ lit: string }} */ (tokens[at]);
  const written = [{ lit: first.lit.slice(first.lit.indexOf('/v2/')) }, ...tokens.slice(at + 1)];
  const text = written.map(t => ('lit' in t ? t.lit : '')).join('');
  return OUTSIDE_CONTRACT.some(o => text.startsWith(o)) ? null : written;
}

/** A written path for a message. @param {Token[]} p */
const spelled = p => p.map(t => ('lit' in t ? t.lit : '${…}')).join('');

module.exports = { operations, routeTokens, matches, mostSpecific, spelled, fromApi };
