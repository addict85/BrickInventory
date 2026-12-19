/**
 * The installed app without network (WU-14) in real Chrome: after sign-in the worker of /sw.js controls
 * the page; requests to the API never pass through it; with page and worker offline a reload still shows
 * the app's own start page with its card „Dieses Gerät ist offline“ (why no collection shows) instead of
 * the browser's error page.
 *
 * Counter-checks (measured 14.12.2026, each alone, then reverted):
 *   A  in public/js/main.js offlineStart() not called → red: “the worker controls the page …”
 *   B  in src/profile/serviceWorker.ts the navigation answered by fetch(r) only → red: “offline, a reload
 *      shows …” (Chrome's error page, no #start-offline)
 *   C  the worker answering every same-origin GET with fetch(r) → red: “the API never passes …”
 *   D  in public/js/components/start-box.js the deviceOffline() branch removed → red: “offline, a reload
 *      shows …” (generic title „Server nicht erreichbar“ only after six seconds)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const OFFLINE = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

test('the installed app starts without network', { concurrency: 1, timeout: 240_000 }, async t => {
  const a = await startApp(t, { name: `offline_${process.pid}`, bundle: 'delivered' });
  if (a.reason) return t.skip(a.reason);
  const { b, until } = a;

  await t.test('the worker controls the page after sign-in, the API never passes through it', async () => {
    await until('!!navigator.serviceWorker.controller', 'worker controls the page', 200);
    /** @type {{ url: any; sw: boolean; }[]} */
    const responses = [];
    b.listener.push(d => {
      if (d.method === 'Network.responseReceived')
        responses.push({ url: d.params.response.url, sw: !!d.params.response.fromServiceWorker });
    });
    await b.tab('Page.reload');
    await until(`document.getElementById('app')?.hidden === false`, 'app after the reload', 300);
    const doc = responses.find(r => new URL(r.url).pathname === '/');
    assert.equal(doc?.sw, true, 'the page came through the worker');
    const api = responses.filter(r => new URL(r.url).pathname.startsWith('/api/'));
    assert.ok(api.length > 0, 'no API request seen');
    assert.deepEqual(
      api.filter(r => r.sw).map(r => r.url),
      [],
      'the API never passes through the worker',
    );
  });

  await t.test('offline, a reload shows the app with its own card instead of the browser error', async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    // Only this test's worker: a shared Chrome (test-run.js) may hold another context's.
    const worker = targetInfos.find(
      (/** @type {{ type: string, browserContextId?: string }} */ x) =>
        x.type === 'service_worker' && (!b.browserContextId || x.browserContextId === b.browserContextId),
    );
    assert.ok(worker, 'no worker target');
    const { sessionId } = await b.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
    await b.send('Network.enable', {}, sessionId);
    await b.send('Network.emulateNetworkConditions', OFFLINE, sessionId);
    await b.tab('Network.emulateNetworkConditions', OFFLINE);
    try {
      await b.tab('Page.reload');
      await until(`document.getElementById('start-offline')?.hidden === false`, 'offline card', 300);
      assert.match(await b.evaluate(`document.getElementById('start-offline-title').textContent`), /offline/);
      assert.match(
        await b.evaluate(`document.getElementById('start-offline-text').textContent`),
        /nicht auf dem Gerät gespeichert/,
      );
    } finally {
      await b.tab('Network.emulateNetworkConditions', { ...OFFLINE, offline: false });
      await b.send('Network.emulateNetworkConditions', { ...OFFLINE, offline: false }, sessionId).catch(() => {});
    }
  });
});
