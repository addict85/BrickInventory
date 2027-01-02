/**
 * The metrics row on the phone fits one line with its explanation below, in real Chrome, in the household.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  .bstat-hint:not(:empty) in mobile.css set to display:none → red: “390 px: "1 set …” (explanation
 *      invisible)
 *   B  (17.12.2026) the inline rule for #bstat-sets-sub in mobile.css removed → red: “390 px: "1 set …”
 *      (copies hidden)
 *   C  (02.01.2027) .bstat::after in mobile.css without font-size and line-height → red: “390 px: "1 set …” (dots)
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

test('metrics row on the phone', {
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

  await t.test('390 px: "1 set · 1 copy · 0 parts · 2 minifigures" in one line, explanation below', async () => {
    const stats = JSON.stringify({
      success: true,
      stats: {
        total_sets: 1,
        total_quantity: 1,
        total_parts: 0,
        set_parts: 0,
        manual_parts: 0,
        total_minifigs: 2,
        total_instructions: 0,
      },
    });
    const intercept = (/** @type {import('../helpers/app-browser').CdpEvent} */ d) => {
      if (d.method !== 'Fetch.requestPaused') return;
      b.tab('Fetch.fulfillRequest', {
        requestId: d.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(stats).toString('base64'),
      }).catch(() => {});
    };
    await size(b, 390, 844, true);
    await closed('#/finanzen');
    b.listener.push(intercept);
    await b.tab('Fetch.enable', { patterns: [{ urlPattern: '*/api/v2/stats*', requestStage: 'Request' }] });
    try {
      await closed('#/sammlung');
      await until(`document.getElementById('bstat-sets').textContent.trim() === '1'`, 'Kennzahlen aus der Antwort');
      await settle();
    } finally {
      await b.tab('Fetch.disable');
      b.listener.splice(b.listener.indexOf(intercept), 1);
    }
    const m = await b.evaluate(`(() => {
      const k = [...document.querySelectorAll('#tab-gallery .brick-stats .bstat')].filter(e => e.checkVisibility());
      const h = document.getElementById('bstat-hint');
      return {
        text: k.map(e => e.querySelector('.bstat-v').textContent.trim() + ' ' + e.querySelector('.bstat-l').textContent.trim()),
        // The strip cuts off what lies outside it, and with it the dot of the figure that begins a line.
        points: (() => {
          const strip = document.querySelector('#tab-gallery .brick-stats');
          const cut = getComputedStyle(strip).overflowX === 'clip' ? strip.getBoundingClientRect().left : 0;
          return k.filter(e => { const dot = getComputedStyle(e, '::after');
            return dot.content.includes('·') && e.getBoundingClientRect().left + parseFloat(dot.left) + 2 >= cut; }).length;
        })(),
        // A dot with a size or line of its own hangs below the number it stands before.
        dots: k.map(e => { const dot = getComputedStyle(e, '::after'), v = e.querySelector('.bstat-v'), n = getComputedStyle(v);
          return dot.fontSize === n.fontSize && dot.lineHeight === n.lineHeight
            && Math.abs(v.getBoundingClientRect().top - e.getBoundingClientRect().top) < 1; }),
        upper: [...new Set(k.map(e => Math.round(e.getBoundingClientRect().top)))],
        lower: Math.max(...k.map(e => e.getBoundingClientRect().bottom)),
        hint: h.checkVisibility() ? h.textContent.trim() : '',
        hintTop: h.getBoundingClientRect().top,
        visibleBelowRows: k.filter(e => e.querySelector('.bstat-s:not(#bstat-sets-sub)')?.checkVisibility()).length,
        copies: (() => {
          const c = document.getElementById('bstat-sets-sub');
          return c.checkVisibility() ? { text: c.textContent.trim(), top: Math.round(c.getBoundingClientRect().top) } : null;
        })(),
      };
    })()`);
    assert.deepEqual(m.text, ['1 Set', '0 Teile', '2 Minifiguren']);
    assert.equal(m.points, 2, 'separator between three metrics');
    assert.deepEqual(m.dots, [true, true, true], 'the dots stand on the line of their numbers');
    assert.equal(m.upper.length, 1, `metrics on several lines: ${m.upper}`);
    assert.equal(m.visibleBelowRows, 0);
    // The copies stay in the row, as in the app: inline next to the sets, not as a line below.
    assert.equal(m.copies?.text, '1 Exemplar');
    assert.ok(Math.abs(m.copies.top - m.upper[0]) < 12, `copies outside the row: ${m.copies.top} vs ${m.upper[0]}`);
    assert.equal(m.hint, 'Teileliste für das Set fehlt noch');
    assert.ok(m.hintTop >= m.lower, 'explanatory sentence below the whole bar');
  });
});
