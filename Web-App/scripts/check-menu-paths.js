#!/usr/bin/env node
'use strict';

/**
 * A help text that sends the reader to “Mehr → X” / “More → X” must name an entry the web page
 * “Mehr” really has (views/more/more.html), in that language: texts written for the Android app
 * pointed web users to places that do not exist. `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
/** @type {Record<string, [string, string]>} */
const LOCALES = { de: ['I18N_DE', 'Mehr'], en: ['I18N_EN', 'More'] };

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
if (errors.length) {
  console.error(`[menu-paths] ${errors.length} path(s) the web page does not have:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('[menu-paths] every “More →” path exists on the page');
