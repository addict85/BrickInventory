/**
 * The split of the dictionaries into core and area files (public/locales/<area>/<lang>.js): the lint
 * rule areaLayoutProblems (scripts/checks/check-locale-texts.js) names a language whose area file is missing,
 * lacks or adds a key, or whose core file still holds an area key; the split tool (cut in
 * scripts/generate/split-locales.js) moves an entry with the comment above it and leaves the rest. The real tree
 * passes.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  the "still holds" loop removed from areaLayoutProblems → red: “a core file that still holds …”
 *   B  the missing-file branch removed → red: “a language without its area file …”
 *   C  cut() without taking the comment lines along → red: “cut moves an entry with its comment …”
 *   D  'monitor.danger_zone' copied back into en.js → red: “the real dictionaries keep the layout”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../scripts/generate/locales');
const { areaLayoutProblems } = require('../../scripts/checks/check-locale-texts');
const { cut } = require('../../scripts/generate/split-locales');

/** @param {Record<string, Record<string, string>>} cores @param {Record<string, Record<string, string>>} admin */
const check = (cores, admin) =>
  areaLayoutProblems(
    Object.keys(cores),
    ['admin'],
    lang => cores[lang] ?? {},
    (_a, lang) => admin[lang] ?? null,
  );

test('a core file that still holds an area key is named; so are a missing and a surplus key', () => {
  assert.deepEqual(
    check({ de: { a: 'A' }, en: { 'x.y': 'Y' } }, { de: { 'x.y': 'Y', 'x.z': 'Z' }, en: { 'x.y': 'Y', 'x.q': 'Q' } }),
    [
      'admin/en.js lacks x.z',
      'admin/en.js has x.q, which admin/de.js does not define',
      'en.js still holds x.y of the area admin (node scripts/generate/split-locales.js)',
    ],
  );
});

test('a language without its area file is named', () => {
  assert.deepEqual(check({ de: {}, fr: {} }, { de: { 'x.y': 'Y' } }), [
    'admin/fr.js is missing (node scripts/generate/split-locales.js)',
  ]);
});

test('cut moves an entry with its comment and leaves headings and other entries', () => {
  const core = [
    'window.I18N_FR = {',
    '  // Admin',
    "  'keep.me': 'reste',",
    '  // Why this one says so.',
    "  'x.y':",
    "    'long',",
    '};',
  ].join('\n');
  const { rest, moved } = cut(core, new Set(['x.y']));
  assert.deepEqual(moved, ["  // Why this one says so.\n  'x.y':\n    'long',"]);
  assert.equal(rest, ['window.I18N_FR = {', '  // Admin', "  'keep.me': 'reste',", '};'].join('\n'));
  assert.deepEqual(cut(rest, new Set(['x.y'])).moved, [], 'a second run moves nothing');
});

test('the real dictionaries keep the layout', () => {
  assert.deepEqual(areaLayoutProblems(L.languages(), L.areas(), L.core, L.area), []);
  assert.deepEqual(L.areas(), ['admin', 'licenses', 'setup', 'vouchers']);
});
