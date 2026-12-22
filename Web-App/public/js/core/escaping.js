import { viewState } from './view-state.js';
// One escaper without document access, because the DOM-free bricklink-xml.js needs it too.

/**
 * Make text safe for HTML and XML: the five entities. `&` first, otherwise `<` would end up as
 * `&amp;lt;`; `&#39;` for the apostrophe because it is valid in both HTML and XML.
 * @param {unknown} s
 */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Every value from the database, a CSV or a third party goes through these, or a free text field is a
// stored XSS.

/** Only same origin, http(s) and image data; unescaped, for html``, which escapes itself. @param {unknown} u */
export function safeUrl(u) {
  const v = String(u ?? '').trim();
  // Browsers read "\" as "/" and strip tab and newline in the middle of an address: "/\host" and
  // "/<tab>/host" would be protocol-relative, i.e. foreign. Neither occurs in a real address.
  if ([...v].some(ch => ch === '\\' || ch.charCodeAt(0) < 32)) return '';
  return /^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(v) ? v : '';
}

/**
 * Color value for data-color-hex="…" (js/core/styles.js) — anything except 6 hex digits is dropped.
 * @param {unknown} hex
 * @param {string} fallback
 */
export function escHex(hex, fallback) {
  const v = String(hex ?? '')
    .trim()
    .replace(/^#/, '');
  return /^[0-9A-Fa-f]{6}$/.test(v) ? '#' + v : fallback || 'var(--s300)';
}

/**
 * Like escHex(), but without the "#": for attributes whose reader adds the hash itself
 * (data-hex). escHex() there would give "##RRGGBB".
 * @param {unknown} hex
 */
export function rawHex(hex) {
  const v = String(hex ?? '')
    .trim()
    .replace(/^#/, '');
  return /^[0-9A-Fa-f]{6}$/.test(v) ? v : '';
}

// Trusted Types: the `app` policy stamps only the text asHtml() just built from SafeHtml; everything
// else hits `default` and fails.
const tt =
  /** @type {{ trustedTypes?: { createPolicy(n: string, r: object): { createHTML(s: string): unknown } } }} */ (
    /** @type {unknown} */ (globalThis)
  ).trustedTypes;
const escapingState = viewState(() => ({
  /** @type {string | null} */
  approved: null,
}));
const policy = tt?.createPolicy('app', {
  createHTML: (/** @type {string} */ s) => {
    if (escapingState.approved === null || s !== escapingState.approved)
      throw new TypeError('Trusted Types: markup only from html``');
    escapingState.approved = null;
    return s;
  },
});
/** Scripts only from our own origin and as files: locale files, pdf.js's worker and the offline start.
 * A blob: address would be script built from text, which the CSP's worker-src refuses as well. @param {string} u */
function ownScript(u) {
  const url = new URL(u, globalThis.location?.href);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.origin !== globalThis.location?.origin) return false;
  return url.pathname === '/sw.js' || /^\/(locales|vendor\/(pdfjs|qrcode)|js)\//.test(url.pathname);
}
tt?.createPolicy('default', {
  createHTML: (/** @type {string} */ s) => {
    if (s === '') return s;
    throw new TypeError('Trusted Types: markup only through the app policy');
  },
  createScriptURL: (/** @type {string} */ u) => {
    if (ownScript(u)) return u;
    throw new TypeError(`Trusted Types: foreign script ${u}`);
  },
  createScript: () => {
    throw new TypeError('Trusted Types: no script from text');
  },
});

/** Markup for the browser (TrustedHTML, or the text itself without Trusted Types): only from
 * html`` or rawHtml(); a plain string is escaped, so it arrives as text. @param {Markup | string} content @returns {string} */
export function asHtml(content) {
  const text = toText(content);
  if (!policy) return text;
  escapingState.approved = text;
  try {
    return /** @type {string} */ (policy.createHTML(text));
  } finally {
    escapingState.approved = null;
  }
}

/** Finished markup: from html`` or rawHtml(). Only this is accepted as markup by setHtml() (dom.js). */
export class SafeHtml {
  /** The marker cannot be forged: Object.create(SafeHtml.prototype) passes instanceof, not this. */
  #mark = true;
  /** @param {string} text */
  constructor(text) {
    this.text = text;
    void this.#mark;
  }
  toString() {
    return this.text;
  }
  /** @param {unknown} value @returns {value is SafeHtml} */
  static isMarked(value) {
    return typeof value === 'object' && value !== null && #mark in value;
  }
}

/** What setHtml() accepts: finished markup, lists of it, or nothing — never a string with data.
 * @typedef {SafeHtml | Markup[] | '' | false | null | undefined} Markup */

/** The text of a markup value: SafeHtml unchanged, everything else escaped. @param {unknown} value @returns {string} */
function toText(value) {
  if (SafeHtml.isMarked(value)) return value.text;
  if (Array.isArray(value)) return value.map(toText).join('');
  if (value === null || value === undefined || value === false) return '';
  return esc(value);
}

/**
 * Escapes every value except pieces from html`` itself, so a forgotten esc() is visible text, not XSS.
 * @param {TemplateStringsArray} parts
 * @param {...unknown} values
 */
export function html(parts, ...values) {
  let s = parts[0] ?? '';
  for (let i = 0; i < values.length; i++) s += toText(values[i]) + (parts[i + 1] ?? '');
  return new SafeHtml(s);
}

/**
 * Instead of rawHtml(list.join('')), which would let every string through; a raw string here is a bug.
 * @param {readonly Markup[]} parts
 * @param {SafeHtml | string} [separator] text is escaped
 */
export function joinHtml(parts, separator = '') {
  const between = toText(separator);
  const pieces = parts.filter(x => x !== '' && x !== null && x !== undefined && x !== false);
  for (const x of pieces)
    if (!SafeHtml.isMarked(x) && !Array.isArray(x)) throw new TypeError('joinHtml: only pieces from html``');
  return new SafeHtml(pieces.map(toText).join(between));
}

/**
 * Markup of a template under views/ that a part imports as text. Like a literal in rawHtml(), every
 * character is in a reviewed file; the ViewTemplate type admits nothing else.
 * @param {ViewTemplate} template
 */
export function templateHtml(template) {
  return new SafeHtml(template);
}

/**
 * Only for a literal in the call (biome/ui-raw-html.grit), where a reviewer sees every character.
 * @public the one sanctioned way around html``, kept even while no view needs it
 * @param {unknown} text
 */
export function rawHtml(text) {
  return new SafeHtml(String(text ?? ''));
}
