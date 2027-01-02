'use strict';

/**
 * The gate of the Android benchmarks (.github/scripts/android/benchmark-check.js): what passes and what is red
 * with a history, without one, around zero and over the absolute limit; and that the gate in the repository
 * names a limit for everything it gates.
 *
 * Counter-checks (measured 27.12.2026, each alone):
 *   A  the margin and Math.abs removed from `allowed` (reference × 1.15) → red “around zero and below it …”
 *   B  the committed reference ignored → red “without a history the committed reference counts”
 *   C  the check for a missing limit removed → red “a gated metric without a limit is red”
 *   D  the caps of `limits` not compared → red “a slow creep …”
 *   F  the warnings not printed → red “a metric nothing stands against …” (measured 2.1.2027)
 *   E  one limit removed from benchmark-gate.json → red “the gate in the repository …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SCRIPTS, ROOT, scratch } = require('../helpers/workflows');

const SCRIPT = path.join(SCRIPTS, 'android', 'benchmark-check.js');
const KEY = 'Scroll.fling sampledMetrics.frameOverrunMs.P90';
const GATE = {
  maxRegression: 0.15,
  reference: 3,
  keep: 4,
  margins: { Ms: 10 },
  committedRegression: 0.5,
  gated: { 'Scroll.fling': ['sampledMetrics.frameOverrunMs.P90'] },
  limits: { 'Scroll.fling': { 'sampledMetrics.frameOverrunMs.P90': 300 } },
};

/**
 * @param {import('node:test').TestContext} t
 * @param {number | undefined} value  the measured overrun; undefined: the benchmark gave none
 * @param {{ gate?: object, before?: number[] }} [o]
 */
function run(t, value, { gate = GATE, before = [] } = {}) {
  const dir = scratch(t, 'benchmark-');
  /** @param {string} name @param {unknown} content */
  const file = (name, content) => {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
    return path.join(dir, name);
  };
  const benchmarks =
    value === undefined
      ? []
      : [{ className: 'x.Scroll', name: 'fling', sampledMetrics: { frameOverrunMs: { P90: value } } }];
  const history = before.length
    ? file('history.json', { runs: before.map(v => ({ values: { [KEY]: v } })) })
    : path.join(dir, 'none.json');
  const record = path.join(dir, 'record.json');
  const args = [file('gate.json', gate), '--history', history, '--record', record, file('data.json', { benchmarks })];
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr, recorded: fs.existsSync(record) };
}

test('against the median of the last runs a regression is red and is not recorded', t => {
  const before = [900, 100, 104, 102];
  const good = run(t, 116, { before });
  assert.equal(good.code, 0, good.out);
  assert.ok(good.recorded);
  const bad = run(t, 120, { before });
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /::error::.*median of 3 runs 102/);
  assert.ok(!bad.recorded, 'a red run became a reference');
});

test('around zero and below it the margin counts, not a percentage', t => {
  for (const reference of [-40, -5, 0, 3]) {
    const before = [reference, reference, reference];
    assert.equal(run(t, reference, { before }).code, 0, `unchanged at ${reference}`);
    assert.equal(run(t, reference + 9, { before }).code, 0, `noise at ${reference}`);
    assert.equal(run(t, reference + 11, { before }).code, 1, `regression at ${reference}`);
  }
});

test('without a history the committed reference counts, with a wider tolerance', t => {
  const gate = { ...GATE, committed: { [KEY]: 100 } };
  assert.equal(run(t, 149, { gate }).code, 0);
  const bad = run(t, 151, { gate });
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /committed reference 100/);
  // Once there is a history, it is the narrower one that counts.
  assert.equal(run(t, 149, { gate, before: [100, 100, 100] }).code, 1);
});

test('a metric nothing stands against but its limit passes with a warning', t => {
  const open = run(t, 120);
  assert.equal(open.code, 0, open.out);
  assert.match(open.out, /::warning::.*no reference yet/);
  assert.doesNotMatch(run(t, 120, { before: [120, 120, 120] }).out, /::warning::/);
});

test('a slow creep over many runs ends at the absolute limit, and so does the first run of all', t => {
  assert.equal(run(t, 301, { before: [290, 295, 299] }).code, 1);
  assert.equal(run(t, 301).code, 1);
  assert.equal(run(t, 299).code, 0);
});

test('a gated metric without a limit is red, and so is one without a result', t => {
  const open = run(t, 1, { gate: { ...GATE, limits: {} } });
  assert.equal(open.code, 1, open.out);
  assert.match(open.out, /no limit in the gate/);
  assert.equal(run(t, undefined).code, 1);
});

test('the gate in the repository has a limit for everything it gates and a reference within it', () => {
  const gate = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'Android-App', 'baselineprofile', 'benchmark-gate.json'), 'utf8'),
  );
  const gated = Object.entries(gate.gated).flatMap(([name, paths]) =>
    paths.map((/** @type {string} */ p) => [name, p]),
  );
  assert.ok(gated.length > 5);
  for (const [name, p] of gated) assert.equal(typeof gate.limits[name]?.[p], 'number', `${name} ${p}`);
  const known = new Map(gated.map(([name, p]) => [`${name} ${p}`, gate.limits[name][p]]));
  for (const [key, value] of Object.entries(gate.committed).filter(([k]) => k !== '_why')) {
    assert.ok(known.has(key), `${key} is not gated`);
    assert.ok(value < known.get(key), `${key} is over its own limit`);
  }
});
