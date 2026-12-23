'use strict';

/**
 * Splits a stylesheet by who can use a rule: the signed-out page ('boot'), the app shell ('app') or one
 * part alone (on-demand.js). A rule follows its selectors' classes and ids: whatever the boot vocabulary
 * covers stays in the page's stylesheet; a rule only one part's markup and code name goes with that part;
 * the rest goes with the app. An unknown class lands in the app, so a missed name costs bytes, never a style.
 */

/**
 * The words a page or module can put into a class or id attribute: attribute values in markup, every
 * piece of a string in code. A word ending in '-' (`tone-${t}`) admits every class with that prefix.
 * @param {string[]} texts
 * @returns {{ words: Set<string>, prefixes: string[] }}
 */
function vocabulary(texts) {
  const words = new Set();
  for (const text of texts)
    for (const m of text.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g))
      for (const w of (m[1] ?? m[2] ?? m[3] ?? '').split(/[^\w-]+/)) if (w) words.add(w);
  return { words, prefixes: [...words].filter(w => w.endsWith('-') && w.length > 2) };
}

/** @param {{ words: Set<string>, prefixes: string[] }[]} vocabs @param {string} name */
const known = (vocabs, name) => vocabs.some(v => v.words.has(name) || v.prefixes.some(p => name.startsWith(p)));

/**
 * Classes and ids a selector needs. What only narrows or widens a match (:not, :is, :where, :has, attribute
 * values) does not count: dropping it can only keep a rule where more pages get it.
 * @param {string} selector
 */
function required(selector) {
  let s = selector.replace(/"[^"]*"|'[^']*'/g, '').replace(/\[[^\]]*\]/g, '');
  let before;
  do {
    before = s;
    s = s.replace(/:(?:not|is|where|has)\([^()]*\)/g, '');
  } while (s !== before);
  return [...s.matchAll(/[.#](-?[_a-zA-Z][\w-]*)/g)].map(m => m[1] ?? '');
}

/**
 * The selectors of a list: split at the commas outside parentheses, so `:is(.a,.b)` stays one selector.
 * @param {string} prelude
 */
function selectorList(prelude) {
  const out = [];
  let depth = 0,
    start = 0;
  for (let j = 0; j < prelude.length; j++) {
    const c = prelude[j];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(prelude.slice(start, j));
      start = j + 1;
    }
  }
  out.push(prelude.slice(start));
  return out;
}

/**
 * The brace that closes the block opening at `open`; braces inside strings do not count.
 * @param {string} css @param {number} open
 */
function closing(css, open) {
  let depth = 0;
  for (let j = open; j < css.length; j++) {
    const c = css[j];
    if (c === '"' || c === "'") j = stringEnd(css, j);
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j;
  }
  return css.length;
}

/** The quote closing the string at `start`; an escaped character never ends it.
 * @param {string} css @param {number} start */
function stringEnd(css, start) {
  for (let j = start + 1; j < css.length; j++) {
    if (css[j] === '\\') j++;
    else if (css[j] === css[start]) return j;
  }
  return css.length;
}

/**
 * Top-level blocks of a stylesheet without comments: `{ prelude, body }`, body without its braces.
 * @param {string} css
 * @returns {{ prelude: string, body: string }[]}
 */
function blocks(css) {
  const out = [];
  for (let i = 0, open = css.indexOf('{'); open >= 0; open = css.indexOf('{', i)) {
    const end = closing(css, open);
    out.push({ prelude: css.slice(i, open).trim(), body: css.slice(open + 1, end) });
    i = end + 1;
  }
  return out;
}

/** @param {string} css */
const withoutComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * @typedef {{ boot: string[], app: string[], parts: Record<string, string[]> }} Sources markup and code per bucket
 */

/**
 * @param {string} css
 * @param {Sources} sources
 * @returns {Map<string, string>} bucket ('boot', 'app' or a part's name) → its rules, unminified
 */
function splitStyles(css, sources) {
  const boot = vocabulary(sources.boot);
  const app = vocabulary(sources.app);
  const parts = Object.entries(sources.parts).map(([name, texts]) => ({ name, vocab: vocabulary(texts) }));
  /** @param {string} selector */
  const bucketOf = selector => {
    const need = required(selector);
    if (need.every(n => known([boot], n))) return 'boot';
    if (need.every(n => known([boot, app], n))) return 'app';
    const owners = parts.filter(p => need.every(n => known([boot, app, p.vocab], n)));
    return owners.length === 1 ? (owners[0]?.name ?? 'app') : 'app';
  };
  /** @param {string} prelude */
  const ruleBucket = prelude => {
    const found = new Set(selectorList(prelude).map(bucketOf));
    if (found.has('boot')) return 'boot';
    return found.size === 1 ? ([...found][0] ?? 'app') : 'app';
  };
  /** @type {Map<string, string[]>} */
  const out = new Map();
  /** @param {string} bucket @param {string} text */
  const add = (bucket, text) => out.set(bucket, [...(out.get(bucket) ?? []), text]);
  for (const { prelude, body } of blocks(withoutComments(css))) {
    if (/^@(media|container|supports)\b/.test(prelude)) {
      /** @type {Map<string, string[]>} */
      const inner = new Map();
      for (const r of blocks(body)) {
        const b = ruleBucket(r.prelude);
        inner.set(b, [...(inner.get(b) ?? []), `${r.prelude}{${r.body}}`]);
      }
      for (const [b, rules] of inner) add(b, `${prelude}{${rules.join('')}}`);
    } else if (prelude.startsWith('@')) add('boot', `${prelude}{${body}}`);
    else add(ruleBucket(prelude), `${prelude}{${body}}`);
  }
  return new Map([...out].map(([b, rules]) => [b, rules.join('\n')]));
}

module.exports = { splitStyles, vocabulary, required, blocks };
