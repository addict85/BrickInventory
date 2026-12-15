#!/usr/bin/env node
'use strict';

/**
 * Two rules for the UI texts that no type checker sees. A help text that sends the reader to
 * “Mehr → X” / “More → X” must name an entry the web page “Mehr” really has (views/more/more.html),
 * in that language: texts written for the Android app pointed web users to places that do not exist.
 * And no text may name an environment variable by its old German name (RENAMED_VARIABLES in
 * src/infra/configEnvironment.ts): an operator searching for it finds it nowhere. Arrows ↑ ↓ say no
 * direction in words (newest or oldest first?) and a screen reader reads “arrow”. English is British
 * (colour, catalogue): one spelling throughout. Every key must be used somewhere (unusedKeys below):
 * dead keys are translated and kept up for nothing. `npm run lint` runs it.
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
for (const [key, text] of Object.entries(locale('en', 'I18N_EN')))
  if (/\b(catalogs?|colors?)\b/i.test(String(text))) errors.push(`en.js ${key}: American spelling`);

/** The app has no page “Einstellungen”/“Settings”: its places are “Mehr → …” and “Konto & Einstellungen → …”.
 * Only these texts walk through another system's settings (a phone, a browser, rebrickable.com). */
const FOREIGN_SETTINGS = ['es.how_android', 'es.how_ios', 'es.how_linux', 'setup.where_rb'];
/** @type {Record<string, RegExp>} */
const SETTINGS_PATH = { de: /(?<!Konto & )\bEinstellungen → /, en: /(?<!Account & )\bSettings → /i };
const foreignSeen = new Set();
for (const [lang, [name]] of Object.entries(LOCALES))
  for (const [key, text] of Object.entries(locale(lang, name)))
    if (SETTINGS_PATH[lang]?.test(String(text))) {
      if (FOREIGN_SETTINGS.includes(key)) foreignSeen.add(key);
      else
        errors.push(`${lang}.js ${key}: “${lang === 'de' ? 'Einstellungen' : 'Settings'} →” names no place of the app`);
    }
for (const key of FOREIGN_SETTINGS.filter(k => !foreignSeen.has(k)))
  errors.push(`${key} is listed in FOREIGN_SETTINGS but names no settings path any more`);

/** Prefixes the code completes at run time (`instr.badge_${kind}`); a key under one counts as used. Each must
 * still occur in the code, or it would hide dead keys. */
const DYNAMIC = [
  'acq.',
  'currency.',
  'instr.badge_',
  'log.level.',
  'monitor.job.',
  'settings.import_scope.',
  'share.view.',
  'shares.status.',
  'stepup.proof.',
  'wanted.out_',
  'wanted.reason_',
];

/** Every .js/.ts/.html of the UI and the server, without build products, vendored code and the dictionaries. */
function sources() {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!['node_modules', 'chunks', 'vendor', 'locales'].includes(e.name)) walk(p);
      } else if (/\.(js|ts|html)$/.test(e.name) && !/bundle|^\.build-/.test(e.name))
        out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  for (const d of ['public/js', 'views', 'src', 'routes']) walk(path.join(ROOT, d));
  for (const f of ['public/i18n.js']) out.push(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  return out.join('\n');
}

/**
 * Keys no source names. A key counts as used when it stands as a whole word in the code, when its
 * plural base does (`x_one` beside `x`, tPlural adds the suffix), or under a DYNAMIC prefix.
 * @param {string[]} keys @param {string} code @param {string[]} dynamic
 * @returns {string[]} unused keys, then dynamic prefixes the code no longer builds
 */
function unusedKeys(keys, code, dynamic = DYNAMIC) {
  const named = (/** @type {string} */ k) => new RegExp(`(^|[^\\w.])${k.replace(/\./g, '\\.')}($|[^\\w.])`).test(code);
  const dead = keys.filter(
    k => !named(k) && !(k.endsWith('_one') && named(k.slice(0, -4))) && !dynamic.some(p => k.startsWith(p)),
  );
  const stale = dynamic.filter(p => !code.includes(`'${p}' +`) && !code.includes(`\`${p}\${`));
  return [...dead.map(k => `${k} is used nowhere`), ...stale.map(p => `dynamic prefix ${p} is built nowhere`)];
}

if (require.main === module)
  for (const [lang, [name]] of Object.entries(LOCALES))
    for (const problem of unusedKeys(Object.keys(locale(lang, name)), sources())) errors.push(`${lang}.js ${problem}`);

if (errors.length) {
  console.error(`[locale-texts] ${errors.length} deviation(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('[locale-texts] menu paths, variable names and used keys agree');

module.exports = { unusedKeys };
