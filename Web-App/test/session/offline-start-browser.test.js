/**
 * The installed app without network (WU-14) in real Chrome: after sign-in the worker of /sw.js controls
 * the page; of the API only the collection's lists pass through it (network first, a copy for offline);
 * tokens, vouchers, settings and accounts never. With the worker offline the last seen list answers from
 * the copy, marked as such; logging out drops the copy. With page and worker offline a reload still shows
 * the app's own start page with its card „Dieses Gerät ist offline“ instead of the browser's error page.
 *
 * Counter-checks (measured 14.12.2026, each alone, then reverted):
 *   A  in public/js/main.js offlineStart() not called → red: “the worker controls the page …”
 *   B  in src/profile/serviceWorker.ts the navigation answered by fetch(r) only → red: “offline, a reload
 *      shows …” (Chrome's error page, no #start-offline)
 *   C  the worker answering every same-origin GET with fetch(r) → red: “only the lists pass …”
 * Counter-checks (measured, patches under test-counterchecks/):
 *   D  in public/js/components/start-box.js the deviceOffline() branch of showPollFailure() removed → red:
 *      “offline, a reload shows …” (generic title „Server nicht erreichbar“ only after six seconds)
 *   E  the vouchers added to the worker's LISTS in serviceWorker.ts → red: “only the lists pass …”
 *   F  listFirstFromNetwork() without the X-Offline-Copy header → red: “offline the last seen list …”
 *   G  clearOfflineData() not called in the logout handler (session.js) → red: “logging out drops the copy”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const OFFLINE = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

/** This test's worker, attached: a shared Chrome (test-run.js) may hold another context's, and Chrome's
 * own extensions run workers too, listed in no fixed order.
 * @param {any} b @returns {Promise<{ sessionId: string }>} */
async function attachWorker(b) {
  const { targetInfos } = await b.send('Target.getTargets');
  const worker = targetInfos.find(
    (/** @type {{ type: string, url: string, browserContextId?: string }} */ x) =>
      x.type === 'service_worker' &&
      x.url.endsWith('/sw.js') &&
      (!b.browserContextId || x.browserContextId === b.browserContextId),
  );
  assert.ok(worker, 'no worker target');
  return b.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
}

test('the installed app starts without network', { concurrency: 1, timeout: 240_000 }, async t => {
  const a = await startApp(t, {
    name: `offline_${process.pid}`,
    bundle: 'delivered',
    holding: patternCollection,
    serviceWorker: true,
  });
  if (a.reason) return t.skip(a.reason);
  const { b, until } = a;
  let listUrl = '';

  await t.test('the worker controls the page after sign-in, only the lists pass through it', async () => {
    await until('!!navigator.serviceWorker.controller', 'worker controls the page', 200);
    /** @type {{ url: any; sw: boolean; }[]} */
    const responses = [];
    b.listener.push(d => {
      if (d.method === 'Network.responseReceived')
        responses.push({ url: d.params.response.url, sw: !!d.params.response.fromServiceWorker });
    });
    await b.tab('Page.reload');
    await until(`document.getElementById('app')?.hidden === false`, 'app after the reload', 300);
    // The collection's part loads after the app shows; its list requests follow then.
    await until(`!!document.querySelector('#gallery .sc')`, 'collection after the reload', 300);
    // Vouchers and tokens are not read on the collection's page: asked here, so a worker that took them in shows.
    await b.evaluate(`Promise.all(['/api/v2/vouchers', '/api/v2/settings/tokens']
      .map(u => fetch(u, { credentials: 'same-origin' }).catch(() => null))).then(() => true)`);
    await a.settle();
    const doc = responses.find(r => new URL(r.url).pathname === '/');
    assert.equal(doc?.sw, true, 'the page came through the worker');
    const api = responses.filter(r => new URL(r.url).pathname.startsWith('/api/'));
    assert.ok(api.length > 0, 'no API request seen');
    const viaWorker = api.filter(r => r.sw).map(r => new URL(r.url).pathname);
    assert.ok(viaWorker.includes('/api/v2/sets'), `the set list passes the worker: ${viaWorker.join(', ')}`);
    assert.deepEqual(
      viaWorker.filter(p => /\/api\/v2\/(auth|settings|vouchers|shares|admin|household|setup)/.test(p)),
      [],
      'accounts, tokens, settings and vouchers never pass through the worker',
    );
    listUrl = api.find(r => new URL(r.url).pathname === '/api/v2/sets')?.url ?? '';
  });

  await t.test('offline the last seen list answers from the copy, nothing else does', async () => {
    const { sessionId } = await attachWorker(b);
    await b.send('Network.enable', {}, sessionId);
    await b.send('Network.emulateNetworkConditions', OFFLINE, sessionId);
    await b.tab('Network.emulateNetworkConditions', OFFLINE);
    try {
      const copy = await b.evaluate(`fetch(${JSON.stringify(listUrl)}, { credentials: 'same-origin' })
        .then(async r => ({ ok: r.ok, marked: r.headers.get('x-offline-copy'), sets: ((await r.json()).sets || []).length }))`);
      assert.deepEqual(copy, { ok: true, marked: '1', sets: copy.sets });
      const secret = await b.evaluate(`fetch('/api/v2/settings/tokens', { credentials: 'same-origin' })
        .then(() => 'answered', () => 'failed')`);
      assert.equal(secret, 'failed', 'the token list came from a copy');
    } finally {
      await b.tab('Network.emulateNetworkConditions', { ...OFFLINE, offline: false });
      await b.send('Network.emulateNetworkConditions', { ...OFFLINE, offline: false }, sessionId).catch(() => {});
    }
  });

  await t.test('offline, a reload shows the app with its own card instead of the browser error', async () => {
    const { sessionId } = await attachWorker(b);
    await b.send('Network.enable', {}, sessionId);
    await b.send('Network.emulateNetworkConditions', OFFLINE, sessionId);
    await b.tab('Network.emulateNetworkConditions', OFFLINE);
    try {
      await b.tab('Page.reload');
      await until(`document.getElementById('start-offline')?.hidden === false`, 'offline card', 300);
      assert.match(await b.evaluate(`document.getElementById('start-offline-title').textContent`), /offline/);
      assert.match(
        await b.evaluate(`document.getElementById('start-offline-text').textContent`),
        /Anmeldung nicht prüfen/,
      );
    } finally {
      await b.tab('Network.emulateNetworkConditions', { ...OFFLINE, offline: false });
      await b.send('Network.emulateNetworkConditions', { ...OFFLINE, offline: false }, sessionId).catch(() => {});
    }
  });

  // The same app: a second startApp in this file would find the first one's database pool ended.
  await t.test('logging out drops the copy', async () => {
    await b.tab('Page.reload');
    await until(`document.getElementById('app')?.hidden === false`, 'app online again', 300);
    await until('!!navigator.serviceWorker.controller', 'worker controls the page', 200);
    // A list read through the worker fills the copy.
    await b.evaluate(`fetch('/api/v2/sets', { credentials: 'same-origin' }).then(() => true)`);
    await until(`caches.has('bim-data')`, 'copy filled', 50);
    await a.settle();
    await b.evaluate(`document.getElementById('btn-logout').click(); true`);
    await until(`!document.getElementById('btn-logout')?.offsetParent || location.pathname === '/'`, 'logged out', 100);
    await until(`caches.has('bim-data').then(x => !x)`, 'copy dropped at logout', 50);
  });
});
