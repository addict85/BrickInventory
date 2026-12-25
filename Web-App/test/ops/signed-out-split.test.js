/**
 * What the build splits off the login page (scripts/split-styles.js, build-frontend.js splitLocales): a
 * rule stays in the page's stylesheet when the login page can use it, goes with the one part that alone
 * names its classes, else with the app; the delivered dictionary keeps the login page's texts and names a
 * hashed module with the rest, which together hold every text once.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  required() keeps the classes inside :not(…) → red: “what only narrows a match does not count”
 * Counter-checks (planned, verify in test phase):
 *   B  vocabulary() without the '-' prefixes → red: “a class built from a prefix counts as named”
 *   C  splitStyles() puts every @media block in 'boot' → red: “a media query splits by its rules”
 *   D  ruleBucket() takes the first selector's bucket instead of any 'boot' → red: “one selector the login
 *      page can use keeps the rule there”
 *   E  splitLocales() without the `${…}` prefix pass in signedOutKeys() → red: “the dictionary keeps the
 *      login page's texts …” (a key the login page builds from a prefix is missing)
 *   F  the rest's file name without the content hash → red: “… names its rest by content”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitStyles } = require('../../scripts/split-styles');
const { splitLocales } = require('../../scripts/build-frontend');
const L = require('../../scripts/generate/locales');

const SOURCES = {
  boot: ['<main id="login-screen"><div class="lcard">…</div></main>', "el.classList.add('open'); `tone-${t}`"],
  app: ['<header class="hright"></header>'],
  parts: {
    parts: ['<div class="parts-list"><div class="part-card"></div></div>'],
    minifigs: ['<div class="figs-grid"></div>', '<div class="part-card"></div>'],
  },
};
/** @param {string} css */
const split = css => Object.fromEntries(splitStyles(css, SOURCES));

test('rules follow the classes their selectors need', () => {
  const b = split(
    `.lcard{a:1}.hright{a:2}.parts-list{a:3}.part-card{a:4}.unknown-x{a:5}#login-screen .lcard{a:6}button{a:7}`,
  );
  assert.match(b.boot, /\.lcard\{a:1\}/);
  assert.match(b.boot, /#login-screen \.lcard\{a:6\}/);
  assert.match(b.boot, /button\{a:7\}/, 'an element selector applies everywhere');
  assert.match(b.app, /\.hright\{a:2\}/);
  assert.match(b.parts, /\.parts-list\{a:3\}/, 'only the parts name it');
  assert.match(b.app, /\.part-card\{a:4\}/, 'two parts name it: it goes with the app');
  assert.match(b.app, /\.unknown-x\{a:5\}/, 'an unknown class costs bytes, never a style');
});

test('what only narrows a match does not count', () => {
  const b = split(`.lcard:not(.parts-list){a:1}.lcard:is(.figs-grid,.x){a:2}[class*="parts-list"]{a:3}`);
  assert.match(b.boot, /\.lcard:not\(\.parts-list\)\{a:1\}/);
  assert.match(b.boot, /\.lcard:is\(\.figs-grid,\.x\)\{a:2\}/);
  assert.match(b.boot, /\[class\*="parts-list"\]\{a:3\}/);
});

test('a class built from a prefix counts as named', () => {
  assert.match(split(`.tone-ok{a:1}`).boot, /\.tone-ok\{a:1\}/);
});

test('one selector the login page can use keeps the rule there', () => {
  assert.match(split(`.parts-list,.lcard{a:1}`).boot, /\.parts-list,\.lcard\{a:1\}/);
});

test('a media query splits by its rules, in source order', () => {
  const b = split(`@media (max-width:640px){.lcard{a:1}.figs-grid{a:2}.lcard .open{a:3}}@keyframes spin{to{b:1}}`);
  assert.match(b.boot, /@media \(max-width:640px\)\{\.lcard\{a:1\}\.lcard \.open\{a:3\}\}/);
  assert.match(b.minifigs, /@media \(max-width:640px\)\{\.figs-grid\{a:2\}\}/);
  assert.match(b.boot, /@keyframes spin\{to\{b:1\}\}/);
});

test("the dictionary keeps the login page's texts and names its rest by content", () => {
  const parts = splitLocales();
  assert.deepEqual(parts.map(p => p.lang).sort(), L.languages());
  for (const p of parts) {
    const global = `I18N_${p.lang.toUpperCase()}`;
    /** @type {Record<string, any>} */
    const window = {};
    new (require('node:vm').Script)(p.page).runInNewContext({ window });
    const page = window[global];
    const rest = JSON.parse(p.rest.replace(/^export default /, '').replace(/;\s*$/, ''));
    const all = L.core(p.lang);
    assert.equal(
      Object.keys(page).length + Object.keys(rest).length,
      Object.keys(all).length,
      `${p.lang}: every text once`,
    );
    for (const k of Object.keys(page)) assert.ok(!(k in rest), `${p.lang}: ${k} in both`);
    assert.ok(page['login.submit'], `${p.lang}: the login button`);
    assert.ok(page['startup.offline_title'], `${p.lang}: the start page`);
    assert.ok(!('parts.jump_label' in page), `${p.lang}: a text of a view stays on the login page`);
    assert.equal(window[`${global}_REST`], `/js/chunks/${p.restName}`);
    assert.match(p.restName, new RegExp(`^locale-${p.lang}-[\\w-]{10}\\.js$`));
  }
});
