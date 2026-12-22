#!/usr/bin/env node
'use strict';

/**
 * Contrast of the colour tokens in every web design, light and dark: text ≥ 4.5:1, chart lines and
 * field borders ≥ 3:1 (WCAG 1.4.3 / 1.4.11). The browser tests check what is on screen; this check
 * covers every design and mode on each lint run, before a view with that pair even exists in a test.
 *
 * It reads the custom properties that apply to <html> (tokens.css, styles.css, themes/*.css), resolves
 * var() and color-mix() and compares the pairs in PAIRS.
 */

const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
/** In the order index.html loads them: later rules of equal specificity win. */
const FILES = [
  'tokens.css',
  'styles.css',
  ...['brick', 'werkbank', 'farbfaecher', 'noppe', 'hochglanz'].map(t => `themes/${t}.css`),
];
/** Werkbank is dark by itself and has no dark variant (shared/design-tokens.json, _dark_why). */
const STATES = [
  ...['classic', 'brick', 'farbfaecher', 'noppe', 'hochglanz'].flatMap(theme => [
    { theme, dark: false },
    { theme, dark: true },
  ]),
  { theme: 'werkbank', dark: false },
];
const TEXT = 4.5;
const GRAPHIC = 3;
/** @type {[string, string, number, string][]} [foreground, background, minimum, where it is used] */
const PAIRS = [
  ['--txt', '--bg', TEXT, 'body text on the page'],
  ['--txt', '--sur', TEXT, 'body text on cards and dialogs'],
  ['--mut', '--bg', TEXT, 'secondary text on the page'],
  ['--mut', '--sur', TEXT, 'secondary text and search placeholders on cards and fields'],
  ['--b600', '--sur', TEXT, 'links and text buttons'],
  ['--a-text', '--a100', TEXT, 'offline band and warnings'],
  ['--r700', '--sur', TEXT, 'field errors'],
  ['--field-border', '--sur', GRAPHIC, 'border of input fields'],
  ['--chart-new', '--sur', GRAPHIC, 'chart line "new"'],
  ['--chart-used', '--sur', GRAPHIC, 'chart line "used"'],
];

/** Index after the bracket that closes the one before `from`, skipping quoted text.
 * @param {string} s @param {number} from @param {string} open @param {string} close */
function closing(s, from, open, close) {
  let depth = 1,
    quote = '',
    j = from;
  for (; j < s.length && depth; j++) {
    const c = s[j] ?? '';
    const q = quoteStep(quote, c);
    if (quote || q) quote = q;
    else depth += c === open ? 1 : c === close ? -1 : 0;
  }
  return j;
}

/** Inside quotes brackets do not count. @param {string} quote the open quote or '' @param {string} c */
function quoteStep(quote, c) {
  if (quote) return c === quote ? '' : quote;
  return c === '"' || c === "'" ? c : '';
}

/** Top-level rules only: @media blocks hold layout, not the colour tokens. @param {string} css */
function rules(css) {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, '');
  /** @type {{ selector: string, body: string }[]} */
  const out = [];
  for (let i = 0, open = s.indexOf('{'); open >= 0; open = s.indexOf('{', i)) {
    const head = s.slice(i, open).trim();
    i = closing(s, open + 1, '{', '}');
    if (!head.startsWith('@')) out.push({ selector: head, body: s.slice(open + 1, i - 1) });
  }
  return out;
}

/** Split at top-level occurrences of `sep` (outside brackets and quotes). @param {string} s @param {string} sep */
function splitTop(s, sep) {
  const parts = [];
  let depth = 0,
    quote = '',
    start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? '';
    const q = quoteStep(quote, c);
    if (quote || q) quote = q;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === sep && !depth) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.map(p => p.trim()).filter(Boolean);
}

/** @param {{ theme: string, dark: boolean }} state @returns {Record<string, string>} */
const rootAttributes = state => ({
  ...(state.theme === 'classic' ? {} : { 'data-theme': state.theme }),
  ...(state.dark ? { 'data-dark': '' } : {}),
});

/**
 * @param {RegExpExecArray} attr @param {Parameters<typeof rootAttributes>[0]} state
 */
function attributeSelector(attr, state) {
  const attrs = rootAttributes(state);
  const value = attr[2] ?? attr[3] ?? attr[4];
  const name = attr[1] ?? '';
  const hit = name in attrs && (value === undefined || attrs[name] === value);
  return hit ? { length: attr[0].length, spec: 1000 } : null;
}

/**
 * The first simple selector of `rest`: its length and specificity, or null when it does not match <html>.
 * @param {string} rest @param {{ theme: string, dark: boolean }} state @returns {{ length: number, spec: number } | null}
 */
function simpleSelector(rest, state) {
  const root = /^(:root|html)/.exec(rest);
  if (root) return { length: root[0].length, spec: root[1] === 'html' ? 1 : 1000 };
  const attr = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]/.exec(rest);
  if (attr) return attributeSelector(attr, state);
  const fn = /^:(is|where|not)\(/.exec(rest);
  if (!fn) return null;
  const end = closing(rest, fn[0].length, '(', ')');
  const inner = splitTop(rest.slice(fn[0].length, end - 1), ',').map(x => matchRoot(x, state));
  const hits = /** @type {number[]} */ (inner.filter(x => x !== null));
  if (fn[1] === 'not') return hits.length ? null : { length: end, spec: 1000 };
  if (!hits.length) return null;
  return { length: end, spec: fn[1] === 'where' ? 0 : Math.max(...hits) };
}

/**
 * Whether a compound selector matches <html> in `state`, and its specificity as one number. Anything
 * that targets another element (combinators, classes, ids, other pseudo-classes) does not match.
 * @param {string} sel @param {{ theme: string, dark: boolean }} state @returns {number | null}
 */
function matchRoot(sel, state) {
  let rest = sel.trim(),
    spec = 0;
  while (rest) {
    const part = simpleSelector(rest, state);
    if (!part) return null;
    spec += part.spec;
    rest = rest.slice(part.length);
  }
  return spec;
}

/**
 * The later declaration wins at equal specificity, as in the cascade. @returns the new order counter
 * @param {Map<string, { value: string, spec: number, order: number }>} props
 * @param {string} body @param {number} spec @param {number} order
 */
function declare(props, body, spec, order) {
  let next = order;
  for (const decl of splitTop(body, ';')) {
    const m = /^(--[\w-]+)\s*:\s*([\s\S]+)$/.exec(decl);
    if (!m) continue;
    const [, name = '', value = ''] = m;
    next++;
    const old = props.get(name);
    if (!old || spec >= old.spec)
      props.set(name, { value: value.replace(/!important\s*$/, '').trim(), spec, order: next });
  }
  return next;
}

/** The custom properties on <html> in one state. @param {{ theme: string, dark: boolean }} state */
function properties(state) {
  /** @type {Map<string, { value: string, spec: number, order: number }>} */
  const props = new Map();
  let order = 0;
  for (const f of FILES)
    for (const r of rules(fs.readFileSync(path.join(PUBLIC, f), 'utf8'))) {
      const specs = splitTop(r.selector, ',')
        .map(s => matchRoot(s, state))
        .filter(x => x !== null);
      if (!specs.length) continue;
      order = declare(props, r.body, Math.max(...specs), order);
    }
  return new Map([...props].map(([k, v]) => [k, v.value]));
}

/** @typedef {{ r: number, g: number, b: number, a: number }} Rgba */

/** @param {string} v @param {Map<string, string>} props @param {number} [depth] @returns {string} */
function resolve(v, props, depth = 0) {
  if (depth > 20) throw new Error(`var() loop at ${v}`);
  return v.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (_, name, fallback) => {
    const own = props.get(name);
    if (own !== undefined) return resolve(own, props, depth + 1);
    if (fallback !== undefined) return resolve(fallback, props, depth + 1);
    throw new Error(`${name} is not defined`);
  });
}

/** @param {string} v @returns {Rgba} */
function color(v) {
  const s = v.trim().toLowerCase();
  if (s === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) return hexColor(m[1] ?? '');
  m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (m) {
    const [r = 0, g = 0, b = 0, a = 1] = (m[1] ?? '')
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number);
    return { r, g, b, a };
  }
  m = /^color-mix\(\s*in srgb\s*,([\s\S]*)\)$/.exec(s);
  if (m) return mixedColor(m[1] ?? '', v);
  throw new Error(`colour not understood: ${v}`);
}

/** @param {string} hex */
function hexColor(hex) {
  const h = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex;
  const n = (/** @type {number} */ i) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

/** @param {string} args @param {string} v @returns {{ r: number, g: number, b: number, a: number }} */
function mixedColor(args, v) {
  const [x, y] = splitTop(args, ',').map(p => {
    const pm = /^([\s\S]*?)\s+([\d.]+)%$/.exec(p);
    return { c: color(pm?.[1] ?? p), p: pm ? Number(pm[2]) / 100 : null };
  });
  if (!x || !y) throw new Error(`color-mix() needs two colours: ${v}`);
  const px = x.p ?? (y.p === null ? 0.5 : 1 - y.p);
  const mix = (/** @type {'r'|'g'|'b'|'a'} */ k) => x.c[k] * px + y.c[k] * (1 - px);
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: mix('a') };
}

/** @param {Rgba} fg @param {Rgba} bg @returns {Rgba} */
const over = (fg, bg) => ({
  r: fg.r * fg.a + bg.r * (1 - fg.a),
  g: fg.g * fg.a + bg.g * (1 - fg.a),
  b: fg.b * fg.a + bg.b * (1 - fg.a),
  a: 1,
});
/** @param {Rgba} c */
const luminance = c =>
  [c.r, c.g, c.b]
    .map(x => x / 255)
    .map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((s, x, i) => s + x * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
/** @param {Rgba} a @param {Rgba} b */
function ratio(a, b) {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Every pair below its minimum, as readable lines. */
function problems() {
  const out = [];
  for (const state of STATES) {
    const props = properties(state);
    const page = over(color(resolve('var(--bg)', props)), { r: 255, g: 255, b: 255, a: 1 });
    for (const [fg, bg, min, use] of PAIRS) {
      const back = over(color(resolve(`var(${bg})`, props)), page);
      const front = over(color(resolve(`var(${fg})`, props)), back);
      const r = ratio(front, back);
      if (r < min)
        out.push(`${state.theme}${state.dark ? ' dark' : ''}: ${fg} on ${bg} ${r.toFixed(2)}:1 < ${min}:1 (${use})`);
    }
  }
  return out;
}

if (require.main === module) {
  const found = problems();
  if (found.length) {
    console.error(`[contrast] ${found.length} pairs below the minimum:\n  ${found.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`[contrast] ${PAIRS.length} pairs in ${STATES.length} design states reach their minimum`);
}

module.exports = { problems, properties, matchRoot };
