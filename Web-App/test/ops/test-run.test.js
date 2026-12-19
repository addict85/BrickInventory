/**
 * scripts/test-run.js chooses the files of a run: every test file in the folders under test/, a selection
 * by path, folder or bare name, and CI shards that take about equally long by the measured durations.
 *
 * Counter-checks (measured 12.12.2026, each alone, reverted afterwards):
 *   A  shardFiles() deals the files out in turn again (i % count) → red: “the shards take about as long:
 *      the longest file goes alone”
 *   B  the median fallback replaced by 0 → red: “an unmeasured file costs the median of its kind”
 *   C  resolveSelection() without the lookup by name → red: “a bare name finds the file in its folder”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { shardFiles, resolveSelection } = require('../../scripts/test-run.js');

/**
 * @param {{ files: string[]; parallel: number; }[]} kinds
 * @param {number} count
 * @param {Record<string, number>} durations
 */
const shards = (kinds, count, durations) =>
  Array.from({ length: count }, (_, i) => shardFiles(kinds, { index: i + 1, count }, durations));

test('the shards take about as long: the longest file goes alone', () => {
  const d = { 'test/a/long.test.js': 40, 'test/a/b.test.js': 10, 'test/b/c.test.js': 10, 'test/b/d.test.js': 10 };
  const files = Object.keys(d);
  const [one, two] = shards([{ files, parallel: 1 }], 2, d);
  assert.deepEqual(one, ['test/a/long.test.js']);
  assert.deepEqual(two?.sort(), ['test/a/b.test.js', 'test/b/c.test.js', 'test/b/d.test.js']);
});

test('every file lands in exactly one shard, kinds weighted by how many run at once', () => {
  const d = { 'test/x/p1.test.js': 8, 'test/x/p2.test.js': 8, 'test/x/b1.test.js': 4, 'test/x/b2.test.js': 4 };
  const kinds = [
    { files: ['test/x/p1.test.js', 'test/x/p2.test.js'], parallel: 4 },
    { files: ['test/x/b1.test.js', 'test/x/b2.test.js'], parallel: 1 },
  ];
  const all = shards(kinds, 2, d);
  assert.deepEqual(all.flat().sort(), Object.keys(d).sort());
  // p1 and p2 cost 2 each in a run of four at a time: each shard gets one of them and one b.
  for (const s of all) assert.equal(s.length, 2, JSON.stringify(all));
});

test('an unmeasured file costs the median of its kind', () => {
  const d = { 'test/x/a.test.js': 30, 'test/x/b.test.js': 30, 'test/x/c.test.js': 30 };
  const files = [...Object.keys(d), 'test/x/new.test.js', 'test/x/new2.test.js', 'test/x/new3.test.js'];
  const all = shards([{ files, parallel: 1 }], 2, d);
  assert.deepEqual(
    all.map(s => s.length),
    [3, 3],
    `new files at cost 0 all land in one shard: ${JSON.stringify(all)}`,
  );
});

test('a bare name finds the file in its folder; a folder stands for its files', () => {
  // Names no real file has: a path that exists on disk is taken as given.
  const all = ['test/ops/zz-one.test.js', 'test/ops/zz-two.test.js', 'test/ui/zz-three.test.js'];
  assert.deepEqual(resolveSelection(['test/zz-one.test.js'], all), ['test/ops/zz-one.test.js']);
  assert.deepEqual(resolveSelection(['test/ops'], all), ['test/ops/zz-one.test.js', 'test/ops/zz-two.test.js']);
  assert.deepEqual(resolveSelection(['test/ops/'], all), ['test/ops/zz-one.test.js', 'test/ops/zz-two.test.js']);
  assert.throws(() => resolveSelection(['test/zz-nowhere.test.js'], all), /no such test file/);
  assert.throws(
    () => resolveSelection(['test/zz-three.test.js'], [...all, 'test/layout/zz-three.test.js']),
    /ambiguous/,
  );
});
