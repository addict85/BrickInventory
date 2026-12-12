/**
 * Switching pages while scrolled down: the header then lies above the window,
 * and the page-name observer must not build an invalid rootMargin from it.
 *
 * Counter-check (measured 29.11.2026):
 *   A  in observeTitle() (public/js/views/shell/navigation.js) Math.max(0, …) removed → red:
 *      “no exception after switching pages scrolled down” (SyntaxError: Failed to
 *      construct 'IntersectionObserver': rootMargin must be specified in absolute
 *      length units or percent)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('page name observer while scrolled down', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, { name: `titel_${process.pid}`, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle(15_000);
  await b.evaluate(`(() => {
    // Room to scroll below #app: the sticky header then leaves the window with it.
    const pad = document.createElement('div');
    pad.style.height = '4000px';
    document.body.append(pad);
    window.scrollTo(0, 2000);
    return true; })()`);
  await until(`document.querySelector('header').getBoundingClientRect().bottom < 0`, 'header above the window');
  const before = b.eventList.filter(e => e.method === 'Runtime.exceptionThrown').length;
  await b.evaluate(`location.hash = '#/finanzen'; true`);
  await until(`document.querySelector('.ntab[data-tab="finance"]')?.classList.contains('active')`, 'Finanzen');
  await settle();

  await t.test('no exception after switching pages scrolled down', () => {
    const thrown = b.eventList
      .filter(e => e.method === 'Runtime.exceptionThrown')
      .slice(before)
      .map(e => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
    assert.deepEqual(thrown, []);
  });
});
