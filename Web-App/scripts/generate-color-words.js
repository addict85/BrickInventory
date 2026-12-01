#!/usr/bin/env node
'use strict';
/**
 * Generates the German colour vocabulary of BOTH UIs from shared/color-words.json, like the design
 * tokens: one source instead of a hand copy in Kotlin. `--check` only compares (CI).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const SOURCE = path.join(ROOT, 'shared', 'color-words.json');
const TARGET_JS = path.join(ROOT, 'Web-App', 'public', 'color-words.js');
const TARGET_KT = path.join(
  ROOT,
  'Android-App',
  'core-ui-state',
  'src',
  'main',
  'java',
  'ch',
  'brickinventoryapp',
  'uistate',
  'ColorWords.kt',
);
const HINT = 'GENERATED from shared/color-words.json by Web-App/scripts/generate-color-words.js — do NOT edit by hand.';

/** @param {{ words: Record<string, string>, prefixes: string[] }} data */
function buildJs(data) {
  const words = Object.entries(data.words).map(([en, de]) => `  ${JSON.stringify(en)}: ${JSON.stringify(de)},`);
  const prefixes = data.prefixes.map(p => `  ${JSON.stringify(p)},`);
  return [
    `// ${HINT}`,
    '',
    '/** English colour word → German, for the display only. @type {Record<string, string>} */',
    'export const COLOR_WORDS_DE = {',
    ...words,
    '};',
    '',
    '/** Words that are written together with the following one in German. */',
    'export const COLOR_PREFIX_DE = new Set([',
    ...prefixes,
    ']);',
    '',
  ].join('\n');
}

/** @param {{ words: Record<string, string>, prefixes: string[] }} data */
function buildKotlin(data) {
  const words = Object.entries(data.words).map(([en, de]) => `        ${JSON.stringify(en)} to ${JSON.stringify(de)},`);
  const prefixes = data.prefixes.map(p => `        ${JSON.stringify(p)},`);
  return [
    'package ch.brickinventoryapp.uistate',
    '',
    `// ${HINT}`,
    '',
    '/** The colour vocabulary of the web app (public/color-words.js), from the same source. */',
    'object ColorWords {',
    '    /** English colour word → German, for the display only. */',
    '    val words: Map<String, String> = mapOf(',
    ...words,
    '    )',
    '',
    '    /** Words that are written together with the following one in German. */',
    '    val prefixes: Set<String> = setOf(',
    ...prefixes,
    '    )',
    '}',
    '',
  ].join('\n');
}

if (require.main === module) {
  const data = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));
  const check = process.argv.includes('--check');
  for (const { file, content } of [
    { file: TARGET_JS, content: buildJs(data) },
    { file: TARGET_KT, content: buildKotlin(data) },
  ]) {
    // A checkout of only the web app (Docker build) has no Android app.
    if (!fs.existsSync(path.dirname(file))) {
      console.log(`[color-words] skipped, folder missing: ${path.relative(ROOT, path.dirname(file))}`);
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
      console.error(`[color-words] outdated: ${path.relative(ROOT, file)} (node scripts/generate-color-words.js)`);
      process.exitCode = 1;
      continue;
    }
    fs.writeFileSync(file, content);
    console.log(`[color-words] ${path.relative(ROOT, file)}`);
  }
}

module.exports = { buildJs, buildKotlin, SOURCE, TARGET_JS, TARGET_KT };
