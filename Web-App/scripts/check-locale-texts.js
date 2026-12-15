#!/usr/bin/env node
'use strict';

/**
 * Two rules for the UI texts that no type checker sees. A help text that sends the reader to
 * “Mehr → X” / “More → X” must name an entry the web page “Mehr” really has (views/more/more.html),
 * in that language: texts written for the Android app pointed web users to places that do not exist.
 * And no text may name an environment variable by its old German name (RENAMED_VARIABLES in
 * src/infra/configEnvironment.ts): an operator searching for it finds it nowhere. Arrows ↑ ↓ say no
 * direction in words (newest or oldest first?) and a screen reader reads “arrow”. English is British
 * (colour, catalogue): one spelling throughout. Every language file names exactly the keys of de.js with
 * the same {placeholders}: a missing key would show German in a French page, a lost {n} a bare number.
 * `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
/** @type {Record<string, [string, string]>} */
const LOCALES = {
  de: ['I18N_DE', 'Mehr'],
  en: ['I18N_EN', 'More'],
  fr: ['I18N_FR', 'Plus'],
  it: ['I18N_IT', 'Altro'],
};

/** @param {string} lang @param {string} name @returns {Record<string, string>} */
function locale(lang, name) {
  /** @type {Record<string, any>} */
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'locales', `${lang}.js`), 'utf8'), { window });
  return window[name];
}

const page = fs.readFileSync(path.join(ROOT, 'views', 'more', 'more.html'), 'utf8');
const keys = [...page.matchAll(/class="more-item"[^>]*>.*?data-i18n="([\w.]+)"/g)].map(m => m[1] ?? '');
/** @type {string[]} */
const errors = [];
for (const [lang, [name, more]] of Object.entries(LOCALES)) {
  const texts = locale(lang, name);
  const entries = keys.map(k => String(texts[k]));
  for (const [key, text] of Object.entries(texts)) {
    for (const part of String(text).split(`${more} → `).slice(1)) {
      if (!entries.some(e => part.startsWith(e)))
        errors.push(`${lang}.js ${key}: “${more} → ${part.slice(0, 30)}…” is not an entry of the page`);
    }
  }
}
const renamed = fs.readFileSync(path.join(ROOT, 'src', 'infra', 'configEnvironment.ts'), 'utf8');
const block = /RENAMED_VARIABLES[^{]*\{([^}]*)\}/.exec(renamed)?.[1] ?? '';
const oldNames = [...block.matchAll(/:\s*'([A-Z0-9_]+)'/g)].map(m => m[1] ?? '');
if (!oldNames.length) errors.push('RENAMED_VARIABLES not found in src/infra/configEnvironment.ts');
for (const [lang, [name]] of Object.entries(LOCALES))
  for (const [key, text] of Object.entries(locale(lang, name)))
    for (const old of oldNames)
      if (new RegExp(`\\b${old}\\b`).test(String(text))) errors.push(`${lang}.js ${key}: old variable name ${old}`);
for (const [lang, [name]] of Object.entries(LOCALES))
  for (const [key, text] of Object.entries(locale(lang, name)))
    if (/[↑↓]/.test(String(text))) errors.push(`${lang}.js ${key}: an arrow instead of words`);
/** @param {unknown} text */
const placeholders = text =>
  [...String(text).matchAll(/\{(\w+)\}/g)]
    .map(m => m[1])
    .sort()
    .join(',');
const german = locale('de', 'I18N_DE');
for (const [lang, [name]] of Object.entries(LOCALES)) {
  const texts = locale(lang, name);
  for (const key of Object.keys(german)) {
    if (!(key in texts)) errors.push(`${lang}.js ${key}: missing`);
    else if (placeholders(texts[key]) !== placeholders(german[key]))
      errors.push(
        `${lang}.js ${key}: placeholders {${placeholders(texts[key])}} instead of {${placeholders(german[key])}}`,
      );
  }
  for (const key of Object.keys(texts)) if (!(key in german)) errors.push(`${lang}.js ${key}: not in de.js`);
}
for (const [key, text] of Object.entries(locale('en', 'I18N_EN')))
  if (/\b(catalogs?|colors?)\b/i.test(String(text))) errors.push(`en.js ${key}: American spelling`);

if (errors.length) {
  console.error(`[locale-texts] ${errors.length} deviation(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('[locale-texts] keys, placeholders, menu paths and variable names agree');
