#!/usr/bin/env node
'use strict';

/**
 * Two rules for the UI texts that no type checker sees. A help text that sends the reader to
 * “Mehr → X” / “More → X” must name an entry the web page “Mehr” really has (views/more/more.html),
 * in that language: texts written for the Android app pointed web users to places that do not exist.
 * And no text may name an environment variable by its old German name (`variables` of
 * env-renamed-variables in compat.json): an operator searching for it finds it nowhere. Arrows ↑ ↓ say no
 * direction in words (newest or oldest first?) and a screen reader reads “arrow”. English is British
 * (colour, catalogue): one spelling throughout. Every language file names exactly the keys of de.js with
 * the same {placeholders}: a missing key would show German in a French page, a lost {n} a bare number.
 * Every key must be used somewhere (unusedKeys below): dead keys are translated and kept up for nothing.
 * The texts of a part (public/locales/<area>/) count like the core file's, and the split holds
 * (areaLayoutProblems below). `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const L = require('../generate/locales');

const ROOT = path.join(__dirname, '..', '..');
/** @type {Record<string, [string, string]>} */
const LOCALES = {
  de: ['I18N_DE', 'Mehr'],
  en: ['I18N_EN', 'More'],
  fr: ['I18N_FR', 'Plus'],
  it: ['I18N_IT', 'Altro'],
};

/** Core and area texts of a language. @param {string} lang @param {string} _name @returns {Record<string, string>} */
const locale = (lang, _name) => L.dictionary(lang);

/**
 * The split into core and areas: the keys of <area>/de.js define an area; every language with a core file
 * has each area file with exactly those keys, and no core file still holds one (scripts/generate/split-locales.js
 * moves them). Otherwise a language would show key names in a part, or carry the texts twice.
 * @param {string[]} languages @param {string[]} areas
 * @param {(lang: string) => Record<string, string>} core @param {(area: string, lang: string) => Record<string, string> | null} area
 * @returns {string[]}
 */
function areaLayoutProblems(languages, areas, core, area) {
  const problems = [];
  for (const a of areas) {
    const defined = Object.keys(area(a, 'de') ?? {});
    if (!defined.length) problems.push(`${a}/de.js is missing or empty: it defines the area`);
    for (const lang of languages) problems.push(...areaFileProblems(a, lang, defined, area(a, lang), core(lang)));
  }
  return problems;
}

/**
 * @param {string} a @param {string} lang @param {string[]} defined
 * @param {Record<string, string> | null} texts @param {Record<string, string>} own
 * @returns {string[]}
 */
function areaFileProblems(a, lang, defined, texts, own) {
  if (!texts) return [`${a}/${lang}.js is missing (node scripts/generate/split-locales.js)`];
  return [
    ...defined.filter(k => !(k in texts)).map(k => `${a}/${lang}.js lacks ${k}`),
    ...Object.keys(texts)
      .filter(k => !defined.includes(k))
      .map(k => `${a}/${lang}.js has ${k}, which ${a}/de.js does not define`),
    ...defined
      .filter(k => k in own)
      .map(k => `${lang}.js still holds ${k} of the area ${a} (node scripts/generate/split-locales.js)`),
  ];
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
const compat = JSON.parse(fs.readFileSync(path.join(ROOT, 'compat.json'), 'utf8'));
/** @type {Record<string, { old: string }>} */
const renamed =
  compat.entries.find((/** @type {{ id: string }} */ e) => e.id === 'env-renamed-variables')?.variables ?? {};
const oldNames = Object.values(renamed).map(v => v.old);
if (!oldNames.length) errors.push('compat.json: env-renamed-variables has no variables');
for (const [lang, [name]] of Object.entries(LOCALES))
  for (const [key, text] of Object.entries(locale(lang, name)))
    for (const old of oldNames)
      if (new RegExp(`\\b${old}\\b`).test(String(text))) errors.push(`${lang}.js ${key}: old variable name ${old}`);
for (const [lang, [name]] of Object.entries(LOCALES))
  for (const [key, text] of Object.entries(locale(lang, name)))
    if (/[↑↓]/.test(String(text))) errors.push(`${lang}.js ${key}: an arrow instead of words`);
// Swiss quotes «» ‹› in German, as the Android app (its quote check in build-logic): „“ ‚‘ are the German-German style.
for (const [key, text] of Object.entries(locale('de', 'I18N_DE')))
  if (/[„“‚‘]/.test(String(text))) errors.push(`de.js ${key}: „“ or ‚‘ instead of «» or ‹›`);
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
  const named = (/** @type {string} */ k) =>
    new RegExp(`(^|[^\\w.])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w.])`).test(code);
  const dead = keys.filter(
    k => !named(k) && !(k.endsWith('_one') && named(k.slice(0, -4))) && !dynamic.some(p => k.startsWith(p)),
  );
  const stale = dynamic.filter(p => !code.includes(`'${p}' +`) && !code.includes(`\`${p}\${`));
  return [...dead.map(k => `${k} is used nowhere`), ...stale.map(p => `dynamic prefix ${p} is built nowhere`)];
}

if (require.main === module) errors.push(...areaLayoutProblems(L.languages(), L.areas(), L.core, L.area));

if (require.main === module)
  for (const [lang, [name]] of Object.entries(LOCALES))
    for (const problem of unusedKeys(Object.keys(locale(lang, name)), sources())) errors.push(`${lang}.js ${problem}`);

if (errors.length) {
  console.error(`[locale-texts] ${errors.length} deviation(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('[locale-texts] keys, placeholders, menu paths, variable names and used keys agree');

module.exports = { unusedKeys, areaLayoutProblems };
