/**
 * One Chrome for all browser files (TEST_CHROME_SHARED=1 in test-run.js, TEST_CHROME_WS): startApp opens each test's page in a
 * browser context of its own (cdp with `isolated`) and disposes it at the end, so cookies and storage of
 * one test never reach the next — cookies ignore the port, and every test server runs on 127.0.0.1.
 * Chrome itself keeps contexts apart; this checks that each page lives in a fresh one and that the
 * context is gone afterwards. The file starts its own Chrome.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  cdp() without its own browser context (`isolated` ignored) → red: “every page gets a context of
 *      its own, gone after close” (no context id)
 *   B  disposeBrowserContext left out of close() → red: the same test (the context is still listed)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { chrome, launchChrome, cdp } = require('../helpers/app-browser');

test('every page gets a context of its own, gone after close', { timeout: 120_000 }, async t => {
  const bin = chrome();
  if (!bin) return t.skip('no Chrome found');
  /** @type {(() => unknown)[]} */
  const stops = [];
  t.after(async () => {
    for (const fn of stops) await fn();
  });
  const { wsUrl } = await launchChrome(bin, fn => stops.push(fn));
  const first = await cdp(wsUrl, { isolated: true });
  const second = await cdp(wsUrl, { isolated: true });
  assert.ok(first.browserContextId && second.browserContextId, 'a page without a context of its own');
  assert.notEqual(first.browserContextId, second.browserContextId);
  const { targetInfos } = await second.send('Target.getTargets');
  const own = targetInfos.find(
    (/** @type {any} */ x) => x.targetId && x.type === 'page' && x.browserContextId === first.browserContextId,
  );
  assert.ok(own, 'the first page is not in its context');
  await first.close();
  const { browserContextIds } = await second.send('Target.getBrowserContexts');
  assert.equal(browserContextIds.includes(first.browserContextId), false, 'the context outlived its test');
  await second.close();
});
