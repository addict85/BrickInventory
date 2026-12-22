/**
 * The finances in real Chrome: the error state hides period, chips and search until a load succeeds,
 * condition and account badges sit on one baseline, and in the “hochglanz” design badge and quiet text
 * keep their contrast on the gradient below them.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  finances-error hides nothing → red: “finance error …” (period and chips visible)
 *   B  .owner-badge back to overflow:hidden → red: “finance table: condition and account …” (badges
 *      offset by 4–6 px)
 *   C  hochglanz.css: badges again with the light of the buttons → red: “contrast …” (#fin-tbl .cond-new 3.03:1);
 *      --mut back to #5a6270 from noppe → red: same place (.fin-footnote 4.21:1)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {number | boolean} width @param {number} height @param {boolean | number} phone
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
/** @param {string} sel */
const visible = sel => `[...document.querySelectorAll(${JSON.stringify(sel)})].map(e => e.checkVisibility())`;

test('finance error state and badges', { concurrency: 1, timeout: 420_000 }, async t => {
  const app = await startApp(t, {
    name: `r27_${process.pid}`,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      // A used copy beside each new one: a set only in new condition shows no badge, the
      // baseline and contrast checks need a visible one in every row.
      await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
        SELECT user_id, set_number, 1, purchase_price, 'U', created_at FROM set_acquisitions WHERE condition = 'N'`);
      // An image delivered by the own server: only with an image is the zoom button usable.
      await db.run(`UPDATE set_catalog SET image_local = '/favicon.svg' WHERE set_number = '10294-1'`);
    },
  });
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

  // First: only without a loaded list and curve does the error land in the chart box.
  await t.test('finance error: period, chips and search gone, back after success', async () => {
    const broken = JSON.stringify({ success: false, error: 'interner Fehler', code: 'internal_error' });
    /** @param {import('../helpers/app-browser').CdpEvent} d */
    const intercept = d => {
      if (d.method !== 'Fetch.requestPaused') return;
      b.tab('Fetch.fulfillRequest', {
        requestId: d.params.requestId,
        responseCode: 500,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(broken).toString('base64'),
      }).catch(() => {});
    };
    b.listener.push(intercept);
    await b.tab('Fetch.enable', { patterns: [{ urlPattern: '*/api/v2/finance/valuation*', requestStage: 'Request' }] });
    const ELEMENTS = '.period-choice .period-btn, #fin-filter button, #fin-search';
    try {
      await size(b, 1280, 900, false);
      await closed('#/finanzen');
      await until(`!!document.querySelector('#portfolio-chart .error-state')`, 'Fehlerzustand');
      const error = await b.evaluate(visible(ELEMENTS));
      assert.equal(error.length, 9);
      assert.deepEqual(error, Array(9).fill(false), 'visible on error');
    } finally {
      await b.tab('Fetch.disable');
      b.listener.splice(b.listener.indexOf(intercept), 1);
    }
    await b.evaluate(`document.querySelector('#portfolio-chart .error-state button[data-click]').click(); true`);
    await until(`!!document.querySelector('#fin-tbl table')`, 'Table after „Erneut versuchen“');
    await settle();
    assert.deepEqual(await b.evaluate(visible(ELEMENTS)), Array(9).fill(true), 'after success');
  });

  await t.test('finance table: condition and account on one baseline', async () => {
    await size(b, 1280, 900, false);
    await closed('#/finanzen');
    await until(`!!document.querySelector('#fin-tbl .owner-badge')`, 'Abzeichen');
    const m = await b.evaluate(`[...document.querySelectorAll('#fin-tbl td.fin-name')].flatMap(td => {
      const a = td.querySelector('.cond-new, .cond-used'), k = td.querySelector('.owner-badge');
      if (!a || !k) return [];
      const lower = x => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect().bottom; };
      // Nur Abzeichen auf derselben Zeile; ein umbrochenes steht zu Recht tiefer.
      if (Math.abs(a.getBoundingClientRect().top - k.getBoundingClientRect().top) > 12) return [];
      return [Math.round((lower(k) - lower(a)) * 10) / 10];
    })`);
    assert.ok(m.length >= 3, `too few rows with both badges: ${m.length}`);
    assert.deepEqual(
      m.filter((/** @type {number} */ x) => Math.abs(x) > 0.5),
      [],
      `Baseline offset in px: ${m.join(', ')}`,
    );
  });

  // The background is measured exactly under the text pixels: image with and without text, where they differ.
  // The computed background color does not know the gradient above it.
  await t.test('contrast "hochglanz" light (390 px): badge and quiet text on their gradient', async () => {
    const sharp = require('sharp');
    /** @param {{ x: number, y: number, width: number, height: number }} r */
    const image = async r =>
      (
        await sharp(
          Buffer.from(
            (
              await b.tab('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
            ).data,
            'base64',
          ),
        )
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
      ).data;
    /** @param {number[]} f */
    const lum = f => {
      /** @param {number} c */
      const k = c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * k(f[0]) + 0.7152 * k(f[1]) + 0.0722 * k(f[2]);
    };
    /** @param {number[]} b
     * @param {number[]} a
     */
    const kontrast = (a, b) => {
      const [h, d] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (h + 0.05) / (d + 0.05);
    };
    // On the phone the footnote sits in the darker foot of the card gradient.
    await size(b, 390, 844, true);
    await b.tab('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await closed('#/finanzen');
    await b.evaluate(`window.__bimApplyTheme('hochglanz'); true`);
    await until(
      `document.documentElement.dataset.theme === 'hochglanz' &&
      getComputedStyle(document.querySelector('#fin-tbl .cond-used')).fontWeight === '800'`,
      'Design „hochglanz“',
    );
    await settle();
    try {
      for (const sel of ['#fin-tbl .cond-used', '.fin-footnote']) {
        const r =
          await b.evaluate(`(() => { const e = document.querySelector('${sel}'); e.scrollIntoView({ block: 'center' });
          const r = e.getBoundingClientRect();
          return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height,
            farbe: getComputedStyle(e).color.match(/[\\d.]+/g).slice(0, 3).map(Number) }; })()`);
        const { farbe: color, ...excerpt } = r;
        const withIt = await image(excerpt);
        await b.evaluate(
          `document.querySelector('${sel}').style.setProperty('color', 'transparent', 'important'); true`,
        );
        const without = await image(excerpt);
        await b.evaluate(`document.querySelector('${sel}').style.removeProperty('color'); true`);
        const values = [];
        for (let i = 0; i < without.length; i += 3)
          if (
            Math.abs(withIt[i] - without[i]) +
              Math.abs(withIt[i + 1] - without[i + 1]) +
              Math.abs(withIt[i + 2] - without[i + 2]) >
            60
          )
            values.push(kontrast(color, [without[i], without[i + 1], without[i + 2]]));
        assert.ok(values.length > 20, `${sel}: no text pixels found (${values.length})`);
        const min = Math.min(...values);
        assert.ok(min >= 4.5, `${sel}: ${min.toFixed(2)}:1 below the text`);
      }
    } finally {
      await b.evaluate(`window.__bimApplyTheme('classic'); true`);
    }
  });
});
