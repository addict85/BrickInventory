/**
 * The build's check of the event allow-list (actionEventProblems in scripts/build-frontend.js) on planted
 * markup: a non-click handler the list lacks is named, so is an entry no markup uses any more, a log-viewer
 * name passes, and the real tree is clean.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  the loop over the markup's names removed → red: “a handler missing from the list is named”
 *   B  the loop over the listed names removed → red: “an entry no markup uses is named”
 *   C  `!own.has(n)` dropped → red: “a name the log viewer dispatches itself passes”
 *   D  `blurOnEnter` deleted from ACTION_EVENTS.keydown → red: “the real tree …” (build --check ends with 1)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { actionEventProblems } = require('../../scripts/build-frontend');

/** @type {Record<string, string[]>} */
const EVENTS = { change: ['saveState'], input: [], blur: [], keydown: [] };

test('a handler missing from the list is named', () => {
  assert.deepEqual(actionEventProblems(['<select data-change="saveState"><input data-input="typed">'], EVENTS), [
    'data-input="typed" is missing from ACTION_EVENTS.input (js/core/action-events.js)',
  ]);
});

test('an entry no markup uses is named', () => {
  assert.deepEqual(actionEventProblems(['<button data-click="saveState">'], EVENTS), [
    'ACTION_EVENTS.change lists saveState, but no markup has data-change="saveState"',
  ]);
});

test('a name the log viewer dispatches itself passes', () => {
  const markup = ['<select data-change="saveState"></select><select data-change="loadLogs">'];
  assert.deepEqual(actionEventProblems(markup, EVENTS, new Set(['loadLogs'])), []);
});

test('the real tree: every handler in the markup is listed, every entry used', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'build-frontend.js'), '--check'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
});
