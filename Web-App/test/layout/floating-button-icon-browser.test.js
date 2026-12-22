/**
 * The floating button shows only its icon, in the real browser, in the household.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  the rules .button-floating > span { display: none } removed → red:
 *      “floating button: icon only” (red after 5 s with waiting for the state)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');

test('floating button', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    OTHERS = `r13x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  buildAndRequire();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  await t.test('floating button: icon only', async () => {
    const button = `(() => { const k = document.querySelector('#tab-gallery .button-floating');
      return { breit: Math.round(k.getBoundingClientRect().width), text: k.querySelector('span').checkVisibility(), name: k.getAttribute('aria-label') }; })()`;
    // Under load scroll event and recomputation come late: the wait is for
    // the state (at most 5 s), checked afterwards — a fixed pause tipped over.
    /** @param {string} condition */
    const sobald = async condition => {
      for (
        let i = 0;
        i < 50 && !(await b.evaluate(`(() => { const z = ${button}; return ${condition}; })()`).catch(() => false));
        i++
      )
        await sleep(100);
    };
    await geh('sammlung');
    await until(`document.querySelectorAll('#gallery .sc').length >= 4`, 'Kacheln');
    await b.evaluate(`scrollTo(0, 0); true`);
    await sobald('z.text');
    assert.equal((await b.evaluate(button)).text, true, 'at the top with a label');
    await b.evaluate(`scrollTo(0, 400); true`);
    await sobald('!z.text && z.breit === 56');
    assert.deepEqual(
      await b.evaluate(button),
      { breit: 56, text: false, name: 'Set hinzufügen' },
      'only the icon when scrolling',
    );
    await b.evaluate(`scrollTo(0, 0); document.documentElement.style.fontSize = '200%'; true`);
    await sobald('!z.text && z.breit <= 120');
    try {
      const row = await b.evaluate(button);
      assert.equal(row.text, false, 'only the icon at 200 %');
      assert.ok(row.breit <= 120, `schmal: ${row.breit} px`);
    } finally {
      await b.evaluate(`document.documentElement.style.fontSize = ''; true`);
    }
  });
});
