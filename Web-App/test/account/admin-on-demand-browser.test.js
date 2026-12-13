/**
 * The administration loads only when an administrator opens it, and then works: the start of the
 * app fetches no admin chunk; opening the monitor fetches it and shows the jobs, the settings list
 * the accounts, and on a fresh page the address picks the settings section. Real Chrome, real ES
 * modules.
 *
 * Counter-checks (08.12.2026, each alone, bundle rebuilt):
 *   A  registerPart('admin', …) without the views ['settings', 'monitor'] → red: “the monitor
 *      shows its jobs” and the cases after it (nothing loads the part when the view opens)
 *   B  in runView() the hooks of the part not run after loading (`if (!before.has(fn)) fn()`
 *      → nothing) → red: “the monitor shows its jobs”
 *   C  in showView() (router.js) jumpTo('settingsSection') again without viewReady() → red:
 *      “the address picks the section”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const ADMIN_CHUNK = `performance.getEntriesByType('resource').some(e => /\\/js\\/chunks\\/admin-entry-/.test(e.name))`;

test('admin part: loaded on first use, then working', { timeout: 120_000 }, async t => {
  const NAME = `teile_${process.pid}`;
  // The chunks themselves are under test: the measurement bundle has them inlined.
  const app = await startApp(t, { name: NAME, bundle: 'delivered' });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();

  await t.test('the start fetches no admin chunk', async () => {
    assert.equal(await b.evaluate(ADMIN_CHUNK), false);
  });

  // First of the admin views: only the hooks the part brings fill it.
  await t.test('the monitor shows its jobs', async () => {
    await b.evaluate(`location.hash = '#/hintergrund'; true`);
    await until(ADMIN_CHUNK, 'admin chunk loaded');
    await until(
      `(() => { const m = document.getElementById('monitor-content');
        return !!m && m.children.length > 0 && !m.querySelector('.load-skeleton'); })()`,
      'monitor content',
    );
  });

  await t.test('the settings list the accounts', async () => {
    await b.evaluate(`location.hash = '#/verwaltung'; true`);
    await until(
      `(document.getElementById('users-tbl')?.textContent || '').includes(${JSON.stringify(NAME)})`,
      'account list',
    );
  });

  await t.test('the address picks the section', async () => {
    await b.evaluate(`location.hash = '#/'; true`);
    await settle();
    await b.evaluate(`location.reload(); true`);
    await until(`document.getElementById('app')?.hidden === false`, 'app after reload');
    await b.evaluate(`location.hash = '#/verwaltung/e-mail'; true`);
    await until(`document.getElementById('settings-smtp')?.classList.contains('settings-active')`, 'e-mail section');
  });
});
