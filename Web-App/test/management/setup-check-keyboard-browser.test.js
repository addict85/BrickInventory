/**
 * "Was fehlt noch zur Einrichtung?" on the login page is a dialog like any other: the focus goes in, Tab stays
 * in, Escape closes, and the focus comes back to the button. The keyboard handling of all dialogs belongs to the
 * app part, which is not loaded before a login; the dialog brings it along.
 *
 * Counter-checks (02.01.2027):
 *   A  the import of generic/dialogs.js out of components/setup-status.js → red: all three parts
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const STATE = {
  ...{ success: true, done: false, configured: false, base_url: null, https: false, degraded: [] },
  steps: [{ id: 'database', ok: true, required: true }],
  ca: { existing: false, download: '/ca.crt' },
};

test('the setup check by keyboard, signed out', { timeout: 120_000 }, async t => {
  const app = await startApp(t, { name: `setupkey_${process.pid}` });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  // The button is there only while the server is not set up; this one is.
  await b.tab('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const f = window.fetch.bind(window);
      window.fetch = (u, o) => String(u?.url ?? u).includes('/v2/setup/state')
        ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(STATE))}, { status: 200, headers: { 'Content-Type': 'application/json' } }))
        : f(u, o); })();`,
  });
  const key = async (/** @type {string} */ name, /** @type {number} */ code, text = '') => {
    const k = { key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', ...(text ? { text } : {}), ...k });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  const OPEN = `document.getElementById('setup-status-modal').classList.contains('open')`;
  const INSIDE = `document.getElementById('setup-status-modal').contains(document.activeElement)`;
  await b.evaluate(`window.__old = true; document.getElementById('btn-logout').click(); true`);
  await until(`!window.__old && document.getElementById('btn-setup-check')?.hidden === false`, 'the button', 200);
  await b.evaluate(`document.getElementById('btn-setup-check').focus(); true`);

  await t.test('Enter opens it and the focus goes in', async () => {
    await key('Enter', 13, '\r');
    await until(OPEN, 'open', 100);
    await until(INSIDE, 'focus inside', 30);
  });
  await t.test('Tab stays inside', async () => {
    for (let i = 0; i < 12; i++) {
      await key('Tab', 9);
      assert.equal(await b.evaluate(INSIDE), true, `after ${i + 1} × Tab`);
    }
  });
  await t.test('Escape closes it and the focus returns to the button', async () => {
    await key('Escape', 27);
    await until(`!${OPEN}`, 'closed', 30);
    await until(`document.activeElement?.id === 'btn-setup-check'`, 'focus back', 30);
  });
});
