/**
 * The closing line of the load test (scripts/ops/loadtest-report.js): errors of any pass are named, also
 * those of the pass beside the catalog import.
 *
 * Counter-check (2.1.2027): printErrors() reading only passes[0] → red: “errors beside the import are named”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { printErrors } = require('../../scripts/ops/loadtest-report');

/** @param {import('node:test').TestContext} t */
function output(t) {
  /** @type {string[]} */
  const lines = [];
  t.mock.method(console, 'log', (/** @type {string} */ line) => lines.push(line));
  return () => lines.join('\n');
}

test('errors beside the import are named', t => {
  const text = output(t);
  assert.equal(printErrors([{ error: {} }, { error: { 'Galerie → HTTP 500': 2 } }]), false);
  assert.match(text(), /2× Galerie → HTTP 500/);
  assert.doesNotMatch(text(), /No errors/);
});

test('a run without errors says so', t => {
  const text = output(t);
  assert.equal(printErrors([{ error: {} }, { error: {} }]), true);
  assert.match(text(), /No errors; every response HTTP 200/);
});
