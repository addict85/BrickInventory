/**
 * The account menu opens “Open-Source-Lizenzen”: the dialog loads the list the build wrote
 * (scripts/checks/check-licenses.js) and shows every shipped package with its license, PDF.js among them.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  registerPart('licenses', …) removed from main.js → red “the menu entry opens the dialog”
 * Counter-checks (planned, verify in test phase):
 *   A  writeLicenses() call removed from buildWebRoot()/placeDeliverySafe() → red “the dialog lists …”
 *      (status shows the error text, no rows)
 *   C  vendored pdfjs-dist entry removed from scripts/checks/licenses.json → red “… PDF.js among them”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

test('third-party licenses from the account menu', { timeout: 180_000 }, async t => {
  const app = await startApp(t, { name: `licenses_${process.pid}` });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();

  await t.test('the menu entry opens the dialog', async () => {
    await b.evaluate(`document.getElementById('btn-umenu').click(); true`);
    await until(`document.getElementById('umenu-pop').hidden === false`, 'menu open');
    await b.evaluate(`document.getElementById('umenu-licenses').click(); true`);
    await until(`document.getElementById('licenses-modal')?.classList.contains('open')`, 'dialog open');
    assert.equal(
      await b.evaluate(`document.getElementById('umenu-pop').hidden`),
      true,
      'the menu closes on the choice',
    );
  });

  await t.test('the dialog lists every shipped package with its license, PDF.js among them', async () => {
    await until(`document.querySelectorAll('#lic-list li').length > 10`, 'list filled');
    const rows = /** @type {string[]} */ (
      await b.evaluate(`[...document.querySelectorAll('#lic-list li')].map(li => li.textContent.trim())`)
    );
    assert.ok(
      rows.some(r => /^pdfjs-dist \S+ — Apache-2\.0/.test(r)),
      rows.slice(0, 5).join('\n'),
    );
    assert.ok(
      rows.some(r => /^express \S+ — MIT/.test(r)),
      'express missing',
    );
    assert.ok(
      rows.every(r => / — \S/.test(r)),
      'a row without a license',
    );
  });
});
