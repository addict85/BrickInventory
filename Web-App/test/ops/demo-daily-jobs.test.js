/**
 * The demo (scripts/ops/demo.js) runs no daily job on its first day: the catalogue sync of 03:00 would load
 * Rebrickable's whole catalogue into it while Lighthouse measures its pages.
 *
 * Counter-check (measured 01.01.2027):
 *   A  justPassed() returns '03:00' → red “at 02:58 the next run is a day away”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const _req = require('../helpers/sources').buildAndRequire();
const { nextTimeOfDay } = _req('src/jobQueue/state/schedule.js');
const { justPassed } = require('../../scripts/ops/demo');

test('the daily jobs of a demo come only the day after', () => {
  for (const [h, min] of /** @type {const} */ ([
    [2, 58],
    [0, 0],
    [23, 59],
  ])) {
    const now = new Date(2027, 0, 1, h, min, 30);
    const [hour, minute] = justPassed(now).split(':').map(Number);
    const wait = nextTimeOfDay({ h: Number(hour), min: Number(minute) }, now).getTime() - now.getTime();
    assert.ok(wait > 23 * 3_600_000, `at ${h}:${min} the next run is a day away, not ${wait / 60_000} min`);
  }
});
