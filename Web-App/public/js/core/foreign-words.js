// Foreign names in the UI language: colours, categories and parts are translated word by word for display only.
import { LANG } from '../../i18n.js';
import { COLOR_WORDS_DE, COLOR_PREFIX_DE } from '../../color-words.js';
import { CATEGORY_WORDS_DE, CATEGORY_PREFIX_DE } from '../../category-words.js';
import { PART_WORDS_DE } from '../../part-words.js';

/**
 * Color name in the UI language; without a name an empty text.
 * @param {string | null | undefined} en
 * @returns {string}
 */
export function colorName(en) {
  if (!en) return '';
  if (LANG !== 'de') return en;

  // Hyphens are kept ("Trans-Clear" → "Trans-Klar"); an unknown word stays English.
  const out = String(en)
    .split(/(\s+|-)/)
    .map(tok => (/^\s+$/.test(tok) ? ' ' : tok === '-' ? '-' : (COLOR_WORDS_DE[tok.toLowerCase()] ?? tok)));
  return joinedColorWords(out);
}

/** @param {string[]} out the translated words, spaces and hyphens */
function joinedColorWords(out) {
  // Attach known modifiers to the next word (dark + bluish + grey become one word), leave unknown words separate.
  // Decided on the previous token, not on the compound — otherwise the chain would break after the second link
  // ab.
  let res = '';
  let joinNext = false;
  for (const cur of out) {
    if (cur === ' ') {
      if (!joinNext) res += ' ';
      continue;
    }
    if (cur === '-') {
      res += '-';
      joinNext = false;
      continue;
    }
    res += joinNext ? cur.charAt(0).toLowerCase() + cur.slice(1) : cur;
    joinNext = COLOR_PREFIX_DE.has(cur);
  }
  return res.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Part category name in the UI language, word by word like the app's CategoryGerman: „Bricks Sloped“ →
 * „Steine schräg“. Commas and dashes stay as separators; unknown words stay English. The vocabulary is
 * generated from shared/category-words.json, the same source as the app's.
 * @param {string | null | undefined} en
 * @returns {string}
 */
export function categoryName(en) {
  if (!en) return '';
  if (LANG !== 'de') return en;
  const text = String(en).trim();
  const words = text.split(/\s+|,|-/).filter(w => w.trim());
  const separators = [...text.matchAll(/\s*(,|-)\s*|\s+/g)].map(m => m[0].trim());
  const german = (/** @type {string} */ w) =>
    Object.hasOwn(CATEGORY_WORDS_DE, w.toLowerCase()) ? CATEGORY_WORDS_DE[w.toLowerCase()] : undefined;
  let res = '';
  words.forEach((word, i) => {
    const before = i > 0 ? german(words[i - 1]) : undefined;
    if (i > 0 && !(before && CATEGORY_PREFIX_DE.has(before))) {
      const sep = separators[i - 1] ?? '';
      res += sep === '' ? ' ' : sep === ',' ? ', ' : ` ${sep} `;
    }
    res += german(word) ?? word;
  });
  return res;
}

/** Every word, and before it the pairs of the list („open stud“): one German word stands for both. */
const PART_WORD = new RegExp(
  [
    ...Object.keys(PART_WORDS_DE)
      .filter(w => w.includes(' '))
      .map(w => `${w}(?!\\p{L})`),
    '\\p{L}+',
  ].join('|'),
  'giu',
);

/**
 * Part name in the UI language, word by word like the app's GermanPartNames: „Brick 2 x 4 with Hole“ →
 * „Stein 2 x 4 mit Loch“. Measures, signs and unknown words stay; the data stays English, so search and
 * BrickLink keep working, and the card shows the part number beside it. From shared/part-words.json.
 * @param {string | null | undefined} en
 * @returns {string}
 */
export function partName(en) {
  if (!en) return '';
  if (LANG !== 'de') return en;
  return String(en).replace(PART_WORD, w =>
    Object.hasOwn(PART_WORDS_DE, w.toLowerCase()) ? PART_WORDS_DE[w.toLowerCase()] : w,
  );
}

/** A shown German word → the English one it stands for; where two share one (tyre, tire), the first. */
const PART_WORDS_EN = new Map();
for (const [en, de] of Object.entries(PART_WORDS_DE))
  if (!PART_WORDS_EN.has(de.toLowerCase())) PART_WORDS_EN.set(de.toLowerCase(), en);

/**
 * Puts a parts search into the query: the typed text finds names captured by hand in German, and with whole
 * words of the translation turned back («Stein 2 x 4» → “brick 2 x 4”) the catalog's English ones, which the
 * card shows translated. The lists are windowed and paged, so this field, not the browser's in-page search,
 * has to find every part.
 * @param {URLSearchParams} p @param {string} q
 */
export function setPartSearch(p, q) {
  p.set('search', q);
  if (LANG !== 'de') return;
  const english = q.replace(/\p{L}+/gu, w => PART_WORDS_EN.get(w.toLowerCase()) ?? w);
  if (english !== q) p.set('search_also', english);
}
