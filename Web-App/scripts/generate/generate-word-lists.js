#!/usr/bin/env node
'use strict';
/**
 * Generates the German display vocabularies (colour, part category and part names) of BOTH UIs from
 * shared/*-words.json, like the design tokens: one source instead of a hand copy in Kotlin. Part names are
 * translated word for word without joining words, so their list has no prefixes.
 * `--check` only compares (CI).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
/** Where the Kotlin list goes: beside its only reader; the part words are also searched by, below the UI. */
const kotlinDir = (/** @type {string} */ module, /** @type {string} */ pkg) =>
  path.join(ROOT, 'Android-App', module, 'src', 'main', 'java', 'ch', 'brickinventoryapp', ...pkg.split('.'));
const SCRIPT = 'Web-App/scripts/generate/generate-word-lists.js';

/**
 * @typedef {{ name: string, what: string, jsWords: string, jsPrefixes?: string, ktObject: string, ktModule?: string, ktPackage?: string }} WordList
 * @typedef {{ words: Record<string, string>, prefixes?: string[] }} Vocabulary
 */

/** @type {WordList[]} */
const LISTS = [
  { name: 'color', what: 'colour', jsWords: 'COLOR_WORDS_DE', jsPrefixes: 'COLOR_PREFIX_DE', ktObject: 'ColorWords' },
  {
    name: 'category',
    what: 'part category',
    jsWords: 'CATEGORY_WORDS_DE',
    jsPrefixes: 'CATEGORY_PREFIX_DE',
    ktObject: 'CategoryWords',
  },
  {
    name: 'part',
    what: 'part name',
    jsWords: 'PART_WORDS_DE',
    ktObject: 'PartWords',
    ktModule: 'core-model',
    ktPackage: 'model.words',
  },
];

const ktPackage = (/** @type {WordList} */ list) => list.ktPackage ?? 'uistate';

/** @param {WordList} list */
function files(list) {
  return {
    source: path.join(ROOT, 'shared', `${list.name}-words.json`),
    js: path.join(ROOT, 'Web-App', 'public', `${list.name}-words.js`),
    kt: path.join(kotlinDir(list.ktModule ?? 'core-ui-state', ktPackage(list)), `${list.ktObject}.kt`),
  };
}

/** @param {WordList} list */
const hint = list => `GENERATED from shared/${list.name}-words.json by ${SCRIPT} — do NOT edit by hand.`;

/** @param {WordList} list @param {Vocabulary} data */
function buildJs(list, data) {
  const words = Object.entries(data.words).map(([en, de]) => `  ${JSON.stringify(en)}: ${JSON.stringify(de)},`);
  const prefixes = list.jsPrefixes
    ? [
        '/** Words that are written together with the following one in German. */',
        `export const ${list.jsPrefixes} = new Set([`,
        ...(data.prefixes ?? []).map(p => `  ${JSON.stringify(p)},`),
        ']);',
        '',
      ]
    : [];
  return [
    `// ${hint(list)}`,
    '',
    `/** English ${list.what} word → German, for the display only. @type {Record<string, string>} */`,
    `export const ${list.jsWords} = {`,
    ...words,
    '};',
    '',
    ...prefixes,
  ].join('\n');
}

/** @param {WordList} list @param {Vocabulary} data */
function buildKotlin(list, data) {
  const words = Object.entries(data.words).map(([en, de]) => `        ${JSON.stringify(en)} to ${JSON.stringify(de)},`);
  const prefixes = list.jsPrefixes
    ? [
        '',
        '    /** Words that are written together with the following one in German. */',
        '    val prefixes: Set<String> = setOf(',
        ...(data.prefixes ?? []).map(p => `        ${JSON.stringify(p)},`),
        '    )',
      ]
    : [];
  return [
    `package ch.brickinventoryapp.${ktPackage(list)}`,
    '',
    `// ${hint(list)}`,
    '',
    `/** The ${list.what} vocabulary of the web app (public/${list.name}-words.js), from the same source. */`,
    `internal object ${list.ktObject} {`,
    `    /** English ${list.what} word → German, for the display only. */`,
    '    val words: Map<String, String> = mapOf(',
    ...words,
    '    )',
    ...prefixes,
    '}',
    '',
  ].join('\n');
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  for (const list of LISTS) {
    const { source, js, kt } = files(list);
    const data = JSON.parse(fs.readFileSync(source, 'utf8'));
    for (const { file, content } of [
      { file: js, content: buildJs(list, data) },
      { file: kt, content: buildKotlin(list, data) },
    ]) {
      // A checkout of only the web app (Docker build) has no Android app.
      if (!fs.existsSync(path.dirname(file))) {
        console.log(`[word-lists] skipped, folder missing: ${path.relative(ROOT, path.dirname(file))}`);
        continue;
      }
      // Read without a separate existence check, so nothing can change in between.
      let current = null;
      try {
        current = fs.readFileSync(file, 'utf8');
      } catch (e) {
        if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e;
      }
      if (current === content) continue;
      if (check) {
        console.error(
          `[word-lists] outdated: ${path.relative(ROOT, file)} (node scripts/generate/generate-word-lists.js)`,
        );
        process.exitCode = 1;
        continue;
      }
      fs.writeFileSync(file, content);
      console.log(`[word-lists] ${path.relative(ROOT, file)}`);
    }
  }
}

module.exports = { LISTS, files, buildJs, buildKotlin };
