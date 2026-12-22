/**
 * The period choice is one segment: one background, the chosen button framed and pressed, in real Chrome, in the household.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  background, border and button shape of .period-choice removed → red: “period as a segment …”
 *      („Segment ohne Grund“)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {number} width @param {number} height @param {boolean} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

test('period as a segment', {
  concurrency: 1,
  timeout: 420_000,
}, async t => {
  const app = await startApp(t, { name: `r28_${process.pid}`, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  /** @param {string} hash */
  const closed = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; scrollTo(0, 0); true`);
    await settle();
  };

  await t.test('period as a segment: one background, the chosen button framed, aria-pressed', async () => {
    await size(b, 390, 844, true);
    await closed('#/finanzen');
    await until(`!!document.querySelector('.period-choice .period-btn')?.checkVisibility()`, 'Zeitraum');
    const m = await b.evaluate(`(() => {
      const g = document.querySelector('.period-choice');
      const k = [...g.querySelectorAll('.period-btn')];
      const s = getComputedStyle(g);
      return {
        reason: s.backgroundColor, rand: s.borderTopWidth,
        upper: [...new Set(k.map(e => Math.round(e.getBoundingClientRect().top)))].length,
        round: k.map(e => parseFloat(getComputedStyle(e).borderTopLeftRadius)),
        pressed: k.map(e => e.getAttribute('aria-pressed')),
        frame: k.map(e => getComputedStyle(e).borderTopColor),
        flaeche: k.map(e => getComputedStyle(e).backgroundColor),
      };
    })()`);
    assert.notEqual(m.reason, 'rgba(0, 0, 0, 0)', 'segment without background');
    assert.equal(m.rand, '1px');
    assert.equal(m.upper, 1, 'Zeitraum bricht um');
    assert.ok(Math.max(...m.round) <= 8, `buttons rounded like pills: ${m.round}`);
    // Without a remembered choice a month is selected (js/components/value-curve.js).
    assert.deepEqual(m.pressed, ['false', 'true', 'false', 'false']);
    assert.deepEqual(
      m.frame.filter((/** @type {unknown} */ _, /** @type {number} */ i) => i !== 1),
      Array(3).fill('rgba(0, 0, 0, 0)'),
      'unselected buttons framed',
    );
    assert.notEqual(m.frame[1], 'rgba(0, 0, 0, 0)', 'selected button without border');
    assert.deepEqual(
      m.flaeche.filter((/** @type {unknown} */ _, /** @type {number} */ i) => i !== 1),
      Array(3).fill('rgba(0, 0, 0, 0)'),
      'unselected buttons with a fill',
    );
  });
});
