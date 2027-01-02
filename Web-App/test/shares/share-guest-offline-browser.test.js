/**
 * A guest reloads the share without a network: the page's own card „Server nicht erreichbar“ instead of the
 * browser's error page, and the viewer once the network is back. The worker (/share-sw.js) keeps only the empty
 * page and its files, never an answer of the API.
 *
 * Counter-checks (02.01.2027, each alone, bundle rebuilt):
 *   A  share-main.js without offlineStart() → red: “a reload without a network …” (no worker)
 *   B  shareWorker.ts without the chunks of share-precache.json → red: the same test (no chunk kept; the browser's own
 *      cache hides it here, a phone may have dropped it)
 *   C  shareWorkerText() ignoring its switch → red: “SERVICE_WORKER=0 …”
 *   D  (patch) the worker keeps an answer of the API → red: “a reload without a network …” (data)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');
const { newShare, sha, CODE } = require('../helpers/guest');

const OFFLINE = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

test('the guest page without a network', { concurrency: 1, timeout: 240_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `share_offline_${process.pid}`,
    bundle: 'delivered',
    serviceWorker: true,
    holding: async (db, uid) => {
      owner = uid;
      await catalogSet(db, '75001-1', { name: 'Geteiltes Set', year: 2020, theme: 'Probe', pieces: 50 });
      await holdsSet(db, uid, '75001-1', 1);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, port } = app;
  const visible = (/** @type {string} */ id) =>
    `!!document.getElementById('${id}') && !document.getElementById('${id}').closest('[hidden]')`;

  await t.test('a reload without a network shows the page’s own card, and the viewer once it is back', async () => {
    await b.tab('Network.clearBrowserCookies');
    const share = await newShare(db, owner);
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/share#t=${share.token}` });
    await until(visible('share-request'), 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [share.id, sha(`${share.id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'viewer');
    await until(`(navigator.serviceWorker.controller?.scriptURL || '').endsWith('/share-sw.js')`, 'the worker', 200);
    await app.settle();

    const { targetInfos } = await b.send('Target.getTargets');
    const worker = targetInfos.find(
      (/** @type {{ type: string, url: string, browserContextId?: string }} */ x) =>
        x.type === 'service_worker' &&
        x.url.endsWith('/share-sw.js') &&
        (!b.browserContextId || x.browserContextId === b.browserContextId),
    );
    assert.ok(worker, 'no worker target');
    const { sessionId } = await b.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
    await b.send('Network.enable', {}, sessionId);
    await b.send('Network.emulateNetworkConditions', OFFLINE, sessionId);
    await b.tab('Network.emulateNetworkConditions', OFFLINE);
    try {
      await b.tab('Page.reload');
      await until(visible('share-unreachable'), 'the own card', 300);
      assert.equal(await b.evaluate(`document.getElementById('share-unreachable-title').checkVisibility()`), true);
      const kept = await b.evaluate(`(async () => { const all = [];
        for (const k of (await caches.keys()).filter(n => n.startsWith('bim-share-'))) for (const r of await (await caches.open(k)).keys()) all.push(new URL(r.url).pathname);
        return { page: all.includes('/share'), chunks: all.some(p => p.startsWith('/js/chunks/share-')), data: all.filter(p => p.startsWith('/api') || p.startsWith('/images')) }; })()`);
      assert.deepEqual(kept, { page: true, chunks: true, data: [] }, 'nothing of the share itself is kept');
    } finally {
      await b.tab('Network.emulateNetworkConditions', { ...OFFLINE, offline: false });
      await b.send('Network.emulateNetworkConditions', { ...OFFLINE, offline: false }, sessionId).catch(() => {});
    }
    await b.evaluate(`document.getElementById('share-retry').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'viewer again', 200);
  });

  await t.test('SERVICE_WORKER=0: the worker empties its own caches and unregisters', async () => {
    const { shareWorkerText } = require(path.join(__dirname, '..', '..', 'dist', 'src', 'shares', 'http', 'index.js'));
    const off = await shareWorkerText(false);
    assert.match(off, /registration\.unregister\(\)/);
    assert.doesNotMatch(off, /addEventListener\('fetch'/);
    assert.match(await shareWorkerText(true), /addEventListener\('fetch'/);
  });
});
