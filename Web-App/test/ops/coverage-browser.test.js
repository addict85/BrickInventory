/**
 * Coverage of the browser tests: under test-run.js --coverage startApp runs the measurement bundle in
 * Chrome and leaves Chrome's counts as a V8 file; report() maps them into public/js. Only Chrome runs
 * here, no jsdom: what counts as run, ran in the browser.
 *
 * Counter-checks (13.12.2026, each alone):
 *   A  startApp without Profiler.startPreciseCoverage (takeCoverage stays null) → red: “Chrome wrote
 *      a V8 file” (no file, doLogin unmeasured)
 *   B  the bundle not swapped (Fetch pattern for app.bundle.js left out) → red: “Chrome wrote a V8
 *      file” (the delivered bundle has another length and is left out)
 *   C  report() without wrappersFirst() → red: “a function never called counts 0” (lines of
 *      openPdfViewer counted as run)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { buildBundle } = require('../../scripts/build-frontend');
const { report } = require('../../scripts/coverage');

/** @param {any} file istanbul file coverage @param {string} name */
function linesOf(file, name) {
  const id = Object.keys(file.fnMap).find(k => file.fnMap[k].name === name);
  assert.ok(id, `${name} in the map`);
  const loc = file.fnMap[id].loc;
  const inside = Object.keys(file.statementMap).filter(
    k => file.statementMap[k].start.line > loc.start.line && file.statementMap[k].end.line < loc.end.line,
  );
  return { calls: file.f[id], inside, run: inside.filter(k => file.s[k] > 0) };
}

test('a function run only in Chrome counts as run, one never called does not', { timeout: 300_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-browser-'));
  const before = { v8: process.env.NODE_V8_COVERAGE, bundle: process.env.TEST_BUNDLE };
  t.after(() => {
    for (const [k, v] of [
      ['NODE_V8_COVERAGE', before.v8],
      ['TEST_BUNDLE', before.bundle],
    ]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const bundle = path.join(dir, 'app.bundle.js');
  const v8 = path.join(dir, 'v8');
  fs.mkdirSync(v8);
  buildBundle(bundle, { sourceMap: true });
  process.env.NODE_V8_COVERAGE = v8;
  process.env.TEST_BUNDLE = bundle;

  let skipped = '';
  // startApp's own t.after hooks hand over the coverage; they have run once the subtest is done.
  await t.test('login in Chrome', async st => {
    const app = await startApp(st, { name: `abd_${process.pid}` });
    if (app.reason) skipped = app.reason;
  });
  if (skipped) {
    t.skip(skipped);
    return;
  }
  // The server is a Node process under NODE_V8_COVERAGE too; only Chrome's file is looked at.
  for (const f of fs.readdirSync(v8)) if (!f.startsWith('browser-')) fs.rmSync(path.join(v8, f));

  await t.test('Chrome wrote a V8 file', () => {
    assert.equal(fs.readdirSync(v8).length, 1, fs.readdirSync(v8).join(', '));
  });

  await report(v8, dir, bundle);
  const all = JSON.parse(fs.readFileSync(path.join(dir, 'coverage-final.json'), 'utf8'));
  const file = (/** @type {string} */ end) => Object.entries(all).find(([f]) => f.endsWith(end))?.[1];

  await t.test('doLogin, run by the login, counts as run', () => {
    const session = file('public/js/views/login/login-form.js');
    assert.ok(session, 'login-form.js measured');
    const login = linesOf(session, 'doLogin');
    assert.ok(login.calls > 0, 'doLogin called');
    assert.ok(login.run.length > 5, `only ${login.run.length} of ${login.inside.length} lines run`);
  });

  await t.test('a function never called counts 0', () => {
    const pdf = file('public/js/generic/pdfviewer.js');
    assert.ok(pdf, 'pdfviewer.js measured');
    const open = linesOf(pdf, 'openPdfViewer');
    assert.equal(open.calls, 0, 'the start opens no PDF');
    assert.ok(open.inside.length > 20, `only ${open.inside.length} lines inside openPdfViewer`);
    assert.deepEqual(open.run, [], 'lines of openPdfViewer counted as run');
  });
});
