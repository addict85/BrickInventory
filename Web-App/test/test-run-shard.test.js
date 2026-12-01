/**
 * The web CI runs the suite in shards (`--shard i/n`), one job each, and a job that aggregates their
 * summaries and coverage. Every file runs in exactly one shard, each kind is spread evenly, the
 * closing line adds the shards up, and a red or missing shard makes the aggregate red.
 *
 * Counter-checks (measured 01.12.2026, each on its own):
 *   A  shardFiles() filters `i % s.count === s.index` (off by one) → red: “every file in exactly one shard”
 *   B  chooseFiles() deals all files out together instead of per kind → red: “browser files spread evenly”
 *   C  aggregate() ignores `code` → red: “a red shard makes the aggregate red”
 *   D  merge() keeps only the last part → red: “a line one shard covered counts”
 *   E  aggregate() without the filter on `shard` → red: TypeError on the coverage JSON beside the summaries
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const { shardFiles, parseShard, aggregate } = require(path.join(ROOT, 'scripts', 'test-run.js'));
const { merge } = require(path.join(ROOT, 'scripts', 'coverage.js'));

const temp = (/** @type {import('node:test').TestContext} */ t, /** @type {string} */ prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('every file in exactly one shard, in roughly equal parts', () => {
  const all = fs
    .readdirSync(__dirname)
    .filter(f => f.endsWith('.test.js'))
    .map(f => path.join('test', f));
  assert.ok(all.length > 500, `only ${all.length} test files`);
  const parts = [1, 2, 3, 4].map(index => shardFiles(all, { index, count: 4 }));
  assert.deepEqual(parts.flat().sort(), [...all].sort(), 'every file in exactly one shard');
  for (const p of parts) assert.ok(Math.abs(p.length - all.length / 4) <= 1, `uneven: ${parts.map(x => x.length)}`);
  assert.deepEqual(shardFiles(all, { index: 2, count: 4 }), parts[1], 'the split is stable');
  assert.deepEqual(parseShard('2/4'), { index: 2, count: 4 });
  for (const wrong of ['0/4', '5/4', '1/0', 'x']) assert.throws(() => parseShard(wrong), /--shard/);
});

test('the runner spreads browser files evenly and reports its shard', { timeout: 120_000 }, t => {
  const dir = temp(t, 'test-run-shard-');
  const files = [];
  for (let i = 0; i < 16; i++) {
    const kind = i < 4 ? 'browser' : 'plain';
    const f = path.join(dir, `p${i}-${kind}.test.js`);
    fs.writeFileSync(f, `require('node:test')('${kind} ${i}', () => {});\n`);
    files.push(f);
  }
  const env = { ...process.env, TEST_RUN_BUILT: '1', SKIP_BROWSER: '1', CADDY_BIN: process.execPath };
  for (const k of ['TEST_DATABASE_URL', 'TEST_DB_TEMPLATE', 'TEST_DB_BASIS', 'TEST_DB_OWN', 'NODE_TEST_CONTEXT'])
    delete env[k];
  const summaries = path.join(dir, 'summaries');
  fs.mkdirSync(summaries);
  for (const index of [1, 2, 3, 4]) {
    const summary = path.join(summaries, `${index}.json`);
    const r = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'test-run.js'), '--shard', `${index}/4`, '--summary', summary, ...files],
      { cwd: ROOT, env, encoding: 'utf8', timeout: 100_000 },
    );
    assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-2000));
    assert.match(r.stdout, new RegExp(`shard ${index}/4`));
    const s = JSON.parse(fs.readFileSync(summary, 'utf8'));
    assert.deepEqual([s.files, s.browser, s.code], [4, 1, 0], 'browser files spread evenly');
  }
  const log = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'test-run.js'), '--aggregate', summaries], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
  assert.equal(log.status, 0, log.stdout + log.stderr);
  assert.match(log.stdout, /4 shards: 16 files, 0 @serial, 4 browser, longest shard \d+ s; skipped: \d+ browser files/);
});

test('a red or missing shard makes the aggregate red', t => {
  const dir = temp(t, 'test-run-aggregate-');
  const write = (/** @type {number} */ index, /** @type {number} */ code) =>
    fs.writeFileSync(
      path.join(dir, `${index}.json`),
      JSON.stringify({ shard: { index, count: 3 }, files: 5, serial: 0, browser: 1, seconds: 9, code }),
    );
  const log = console.log;
  console.log = () => {};
  try {
    write(1, 0);
    write(2, 0);
    assert.equal(aggregate(dir), 1, 'a missing shard makes the aggregate red');
    write(3, 1);
    assert.equal(aggregate(dir), 1, 'a red shard makes the aggregate red');
    write(3, 0);
    assert.equal(aggregate(dir), 0, 'three green shards are green');
    fs.writeFileSync(path.join(dir, 'coverage-final.json'), JSON.stringify({ '/x.js': { s: {} } }));
    assert.equal(aggregate(dir), 0, 'coverage files in the shard artifacts are not summaries');
  } finally {
    console.log = log;
  }
});

test('the coverage of the shards is merged: a line one shard covered counts', t => {
  const dir = temp(t, 'coverage-merge-');
  // Any server file: the merge works on the coverage data, the file is not read.
  const file = path.join(ROOT, 'dist', 'server.js');
  const part = (/** @type {number} */ index, /** @type {Record<string, number>} */ s) => {
    fs.mkdirSync(path.join(dir, `in-${index}`), { recursive: true });
    const line = (/** @type {number} */ l) => ({ start: { line: l, column: 0 }, end: { line: l, column: 9 } });
    const coverage = {
      [file]: { path: file, statementMap: { 0: line(1), 1: line(2) }, fnMap: {}, branchMap: {}, s, f: {}, b: {} },
    };
    fs.writeFileSync(path.join(dir, `in-${index}`, 'coverage-final.json'), JSON.stringify(coverage));
  };
  part(1, { 0: 1, 1: 0 });
  part(2, { 0: 0, 1: 3 });
  const { areas, parts } = merge([dir], path.join(dir, 'out'));
  assert.equal(parts, 2);
  assert.equal(areas.server, 100, 'a line one shard covered counts');
  assert.ok(fs.existsSync(path.join(dir, 'out', 'lcov.info')), 'the merged lcov report is written');
});
