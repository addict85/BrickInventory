/**
 * scripts/checks/check-licenses.js on planted trees: a production package under a license off the list
 * fails, a devDependency does not count, an SPDX choice passes when one branch is allowed, a package
 * without a license fails unless an override names it, and a vendored file needs its license text.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  `!meta.dev` dropped from the filter in collect() → red “a devDependency does not count”
 * Counter-checks (planned, verify in test phase):
 *   B  `or.some(…)` turned into `or.every(…)` → red “one allowed branch of an OR is enough”
 *   C  `and.every(…)` turned into `and.some(…)` → red “every part of an AND must be allowed”
 *   D  the override lookup removed from npmEntry() → red “an override names the license of a package without one”
 *   E  the licenseFile existence check removed → red “a vendored file needs its license text”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collect } = require('../../scripts/checks/check-licenses.js');

/** @type {import('../../scripts/checks/check-licenses.js').Policy} */
const POLICY = { allowed: ['MIT', 'Apache-2.0', 'LGPL-3.0-or-later'], overrides: {}, vendored: [] };

/**
 * @param {import('node:test').TestContext} t
 * @param {Record<string, { license?: string, dev?: boolean }>} packages name → package.json fields
 * @param {Record<string, string>} [files] further files below the root
 */
function tree(t, packages, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-licenses-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  /** @type {Record<string, object>} */
  const lock = { '': { name: 'app' } };
  for (const [name, { license, dev }] of Object.entries(packages)) {
    lock[`node_modules/${name}`] = { version: '1.0.0', ...(dev ? { dev: true } : {}) };
    const dir = path.join(root, 'node_modules', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }));
  }
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: lock }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test('a production package under a license off the list fails, with its name', t => {
  const { entries, problems } = collect(tree(t, { ok: { license: 'MIT' }, bad: { license: 'GPL-2.0-only' } }), POLICY);
  assert.deepEqual(
    entries.map(e => [e.name, e.license]),
    [
      ['bad', 'GPL-2.0-only'],
      ['ok', 'MIT'],
    ],
  );
  assert.deepEqual(problems, ['bad@1.0.0: GPL-2.0-only is not on the list']);
});

test('a devDependency does not count', t => {
  const { entries, problems } = collect(tree(t, { tool: { license: 'SSPL-1.0', dev: true } }), POLICY);
  assert.deepEqual(entries, []);
  assert.deepEqual(problems, []);
});

test('one allowed branch of an OR is enough', t => {
  const { problems } = collect(tree(t, { dual: { license: '(GPL-2.0-only OR MIT)' } }), POLICY);
  assert.deepEqual(problems, []);
});

test('every part of an AND must be allowed', t => {
  const root = tree(t, {
    sharp: { license: 'Apache-2.0 AND LGPL-3.0-or-later' },
    mixed: { license: 'MIT AND (SSPL-1.0 OR BUSL-1.1)' },
  });
  assert.deepEqual(collect(root, POLICY).problems, ['mixed@1.0.0: MIT AND (SSPL-1.0 OR BUSL-1.1) is not on the list']);
});

test('an override names the license of a package without one', t => {
  const root = tree(t, { busboy: {} });
  assert.match(collect(root, POLICY).problems.join('\n'), /busboy@1\.0\.0: no license field/);
  const policy = { ...POLICY, overrides: { 'busboy@1.0.0': { license: 'MIT', why: 'LICENSE is MIT' } } };
  const { entries, problems } = collect(root, policy);
  assert.deepEqual(problems, []);
  assert.equal(entries[0]?.license, 'MIT');
});

test('a vendored file needs its license text next to it', t => {
  const vendored = [{ name: 'pdfjs', folder: 'public/vendor/pdfjs', licenseFile: 'LICENSE', license: 'Apache-2.0' }];
  const without = tree(t, {}, { 'public/vendor/pdfjs/pdf.min.mjs': '' });
  assert.deepEqual(collect(without, { ...POLICY, vendored }).problems, [
    'public/vendor/pdfjs: LICENSE is missing next to the shipped files',
  ]);
  const withText = tree(t, {}, { 'public/vendor/pdfjs/LICENSE': 'Apache License' });
  const { entries, problems } = collect(withText, { ...POLICY, vendored });
  assert.deepEqual(problems, []);
  assert.deepEqual(
    entries.map(e => [e.name, e.license, e.source]),
    [['pdfjs', 'Apache-2.0', 'vendor']],
  );
});
