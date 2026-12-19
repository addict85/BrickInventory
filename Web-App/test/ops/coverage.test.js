/**
 * scripts/coverage.js: from real V8 files an lcov report with
 * scopes is created, and the thresholds turn a decline red.
 *
 * Counter-checks (05.11.2026, each alone):
 *   A  filter in report() no longer lets dist/ through → “a run over
 *      dist/ …” red (server 0 %)
 *   B  in check() `ist[k] < s - 100` instead of `!(ist[k] >= s)` → “below the threshold
 *      is red …” red
 *   C  (12.12.2026) report() applies script.functions in V8's order again (wrappersFirst() left
 *      out) → “a function never called counts 0 …” red (openPdfViewer's lines counted as run)
 *   D  (19.12.2026) summarize() without the `branches` sum → “branches are summed over all
 *      areas …” red (branches undefined)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildDist } = require('../helpers/sources');
const { buildBundle } = require('../../scripts/build-frontend');
const { report, check, summarize } = require('../../scripts/coverage');

const ROOT = path.join(__dirname, '..', '..');

test('a run over dist/ yields lcov and areas', async () => {
  buildDist();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abdeckung-'));
  try {
    const v8 = path.join(dir, 'v8');
    // A small real run: load a module from dist/ and call a function.
    const r = spawnSync(
      process.execPath,
      ['-e', "const f = require('./dist/src/infra/errorTexts.js'); console.log(typeof f)"],
      { cwd: ROOT, env: { ...process.env, NODE_V8_COVERAGE: v8 }, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    const areaList = await report(v8, dir);
    assert.ok(areaList.server > 0, JSON.stringify(areaList));
    assert.equal(areaList.ui, 0);
    const lcov = fs.readFileSync(path.join(dir, 'lcov.info'), 'utf8');
    assert.match(lcov, /^SF:.*dist\/src\/infra\/errorTexts\.js$/m);
    assert.doesNotMatch(lcov, /node_modules/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('below the limit is red, above it is not', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'schranke-')), 's.json');
  fs.writeFileSync(file, JSON.stringify({ total: 80, ui: 50 }));
  assert.deepEqual(check({ total: 85, ui: 50 }, file), []);
  assert.deepEqual(check({ total: 79.9, ui: 60 }, file), ['total: 79.9 % < 80 %']);
  assert.deepEqual(check({ total: 90 }, file), ['ui: undefined % < 50 %']);
});

test('branches are summed over all areas, beside the lines per area', () => {
  /** @type {Record<string, { lines: { covered: number, total: number }, branches: { covered: number, total: number } }>} */
  const files = {
    [path.join(ROOT, 'dist', 'src', 'a.js')]: { lines: { covered: 9, total: 10 }, branches: { covered: 3, total: 4 } },
    [path.join(ROOT, 'public', 'js', 'b.js')]: { lines: { covered: 1, total: 1 }, branches: { covered: 5, total: 6 } },
  };
  const areas = summarize({
    files: () => Object.keys(files),
    fileCoverageFor: (/** @type {string} */ f) => ({ toSummary: () => files[f] }),
  });
  assert.equal(areas.total, 90.9);
  assert.equal(areas.server, 90);
  assert.equal(areas.ui, 100);
  assert.equal(areas.branches, 80, 'eight of ten branches, both areas together');
});

test('a function never called counts 0, also in a module a part reaches', { timeout: 120_000 }, async () => {
  // pdfviewer.js sits in the main bundle and in the vouchers part's graph, so esbuild wraps it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abdeckung-ui-'));
  try {
    const bundle = path.join(dir, 'app.bundle.js');
    buildBundle(bundle, { sourceMap: true });
    const v8 = path.join(dir, 'v8');
    const r = spawnSync(
      process.execPath,
      [
        '-e',
        "require('./test/helpers/ui').openUi({}, { loggedIn: false }).then(({ w }) => { w.close(); process.exit(0); })",
      ],
      { cwd: ROOT, env: { ...process.env, NODE_V8_COVERAGE: v8, TEST_BUNDLE: bundle }, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    await report(v8, dir, bundle);
    const all = JSON.parse(fs.readFileSync(path.join(dir, 'coverage-final.json'), 'utf8'));
    const pdf = Object.entries(all).find(([f]) => f.endsWith('public/js/generic/pdfviewer.js'))?.[1];
    assert.ok(pdf, 'pdfviewer.js measured');
    const id = Object.keys(pdf.fnMap).find(k => pdf.fnMap[k].name === 'openPdfViewer');
    assert.equal(pdf.f[id], 0, 'the login page opens no PDF');
    const loc = pdf.fnMap[id].loc;
    const inside = Object.keys(pdf.statementMap).filter(
      k => pdf.statementMap[k].start.line > loc.start.line && pdf.statementMap[k].end.line < loc.end.line,
    );
    assert.ok(inside.length > 20, `only ${inside.length} lines inside openPdfViewer`);
    assert.deepEqual(
      inside.filter(k => pdf.s[k] !== 0),
      [],
      'lines of openPdfViewer counted as run',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
