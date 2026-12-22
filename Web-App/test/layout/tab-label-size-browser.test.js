/**
 * The labels of the navigation bar never drop below 12 px, at narrow widths and enlarged fonts, in
 * real Chrome on the real server (@serial: Chrome).
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  .tab-label back to calc(var(--fs-0) * .8) → red: “tab labels” (10.8 px at 320 px, 18 px font)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('tab labels', { concurrency: 1, timeout: 280_000 }, async t => {
  const NAME = `uxw1_${process.pid}`;
  const EXTERNAL = `https://example.org/anleitung-${process.pid}.pdf`;
  const LOCAL = `/anleitungen/geteilt-${process.pid}.pdf`;
  const app = await startApp(t, {
    name: NAME,
    allDesigns: true,
    holding: async (db, uid) => {
      await patternCollection(db, uid);
      // One instruction of each kind: imported from outside, imported and stored, uploaded by hand.
      // Shared rows outlive the account; those of an earlier run would add to the three.
      await db.run(`DELETE FROM shared_instructions WHERE url LIKE 'https://example.org/anleitung-%'`);
      await db.run(`INSERT INTO shared_instructions (set_number, url, description) VALUES ($1, $2, 'Buch 1')`, [
        SN,
        EXTERNAL,
      ]);
      await db.run(
        `INSERT INTO shared_instructions (set_number, url, description, local_path) VALUES ($1, $2, 'Buch 2', $3)`,
        [SN, `${EXTERNAL}?2`, LOCAL],
      );
      await db.run(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigene', $3)`,
        [uid, SN, `/anleitungen/eigen-${process.pid}.pdf`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Without a Rebrickable key the setup wizard opens after startup (if it does, within two seconds).
  await until(`!!document.querySelector('#setup-modal.open')`, 'Setup', 20).catch(() => {});
  await b.evaluate(klick('#setup-modal.open [data-click="setupLater"]'));
  await settle();

  await t.test('tab labels never below 12 px', async () => {
    const small = [];
    for (const [width, font] of [
      [320, 16],
      // Slightly larger font is the tight case: the bar already goes to two rows, the label shrinks by a fifth.
      [320, 18],
      [390, 20],
      [320, 32],
    ]) {
      await b.tab('Emulation.setDeviceMetricsOverride', {
        width: width,
        height: 640,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await b.tab('Page.setFontSizes', { fontSizes: { standard: font, fixed: Math.round(font * 0.8) } });
      await settle();
      for (const l of await b.evaluate(`[...document.querySelectorAll('nav .ntab')].filter(t => t.checkVisibility())
        .map(t => t.querySelector('.tab-label')).map(l => [l.textContent.trim(), parseFloat(getComputedStyle(l).fontSize)])`))
        if (l[1] < 12) small.push(`${width} px, ${font} px: ${l[0]} ${l[1]} px`);
    }
    await b.tab('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.deepEqual(small, []);
  });
});
