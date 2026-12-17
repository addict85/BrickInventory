'use strict';

/**
 * The dictionaries as node reads them: public/locales/<lang>.js (classic script, window.I18N_XX, loaded
 * with the page) and public/locales/<area>/<lang>.js (module, `export default { … }`, loaded with the
 * area's part). One reader, so the lint rules, the split tool and the tests see the same texts.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'public', 'locales');

/** Languages with a core file, e.g. ['de', 'en']. */
const languages = () =>
  fs
    .readdirSync(DIR)
    .filter(f => /^[a-z]{2}\.js$/.test(f))
    .map(f => f.slice(0, 2))
    .sort();

/** Areas with a folder, e.g. ['admin', 'setup', 'vouchers']. */
const areas = () =>
  fs
    .readdirSync(DIR, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name)
    .sort();

/** @param {string} lang @returns {Record<string, string>} */
function core(lang) {
  /** @type {Record<string, any>} */
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(DIR, `${lang}.js`), 'utf8'), { window });
  return window[`I18N_${lang.toUpperCase()}`] ?? {};
}

/** @param {string} area @param {string} lang @returns {Record<string, string> | null} null without the file */
function area(area, lang) {
  const file = path.join(DIR, area, `${lang}.js`);
  if (!fs.existsSync(file)) return null;
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8').replace(/^export default /m, 'module.exports = '), sandbox);
  return /** @type {Record<string, string>} */ (sandbox.module.exports);
}

/** Every text of a language, core and areas, as the app has it once every part is loaded. @param {string} lang */
function dictionary(lang) {
  return Object.assign({}, core(lang), ...areas().map(a => area(a, lang) ?? {}));
}

module.exports = { DIR, languages, areas, core, area, dictionary };
