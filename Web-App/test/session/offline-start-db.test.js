/**
 * The installed app's offline start (WU-14): GET /sw.js, built from the signed-out start page, keeps that
 * page and its stamped assets and answers only a failed navigation to `/` and those exact addresses. API,
 * share and every other path pass by. SERVICE_WORKER=0 serves a worker that empties its caches and
 * unregisters itself, and the page then removes an installed one. The worker runs here in a vm with fake
 * caches; the page module in jsdom.
 *
 * Counter-checks (measured 14.12.2026, each alone, then reverted):
 *   A  in src/profile/serviceWorker.ts the fetch handler answering every same-origin GET → red: “the
 *      worker answers only …” (/api/v2/sets and /share are answered)
 *   B  the navigation branch without the offline fallback (fetch(r) only) → red: the same test (offline
 *      `/` rejects)
 *   C  the activate handler deleting nothing → red: “a new version clears the old cache …”
 *   D  in routes/pages.ts /sw.js without Cache-Control no-cache → red: “GET /sw.js …”
 *   E  serviceWorkerText() ignoring config.serviceWorker → red: “SERVICE_WORKER=0 …” (no unregister)
 *   F  in public/js/generic/offline-start.js the data-sw="off" branch removed → red: “the page registers
 *      …” (registers instead of unregistering)
 *
 * Counter-checks (20.12.2026, intended):
 *   G  serviceWorkerScript() without the chunks of precache.json → red: “the worker keeps the app's
 *      chunks”
 *   H  the navigation branch back to `/` only → red: “offline every page of the app …” (/reset passes by)
 *   I  (20.12.2026, measured) the pattern's `\\/` written as `\/` in the template literal → red: every test
 *      that runs the worker (the emitted script does not parse)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { moduleWindow } = require('../helpers/bundle');

const ORIGIN = 'https://brick.example';

/** The worker in a vm: its handlers, fake Cache Storage, and whether the network is down.
 * @param {string} script
 */
function workerScope(script) {
  /** @type {Record<string, (event: object) => void>} */
  const handlers = {};
  /** @type {Map<string, Map<string, string>>} */
  const store = new Map();
  const net = { offline: false, fetched: /** @type {string[]} */ ([]) };
  const scope = {
    location: { origin: ORIGIN },
    unregistered: false,
    addEventListener: (/** @type {string} */ n, /** @type {(event: object) => void} */ f) => {
      handlers[n] = f;
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: {
      unregister: async () => {
        scope.unregistered = true;
        return true;
      },
    },
  };
  /** @param {string} name */
  const open = async name => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      addAll: async (/** @type {(string | { url: string })[]} */ list) => {
        for (const r of list) m.set(typeof r === 'string' ? r : r.url, 'cached');
      },
      match: async (/** @type {string} */ u) => (m.has(u) ? `cache:${u}` : undefined),
    };
  };
  const caches = {
    keys: async () => [...store.keys()],
    delete: async (/** @type {string} */ k) => store.delete(k),
    open,
  };
  class Request {
    constructor(/** @type {string} */ url) {
      this.url = url;
    }
  }
  /** @param {{ url: string; }} r */
  const fetch = async r => {
    net.fetched.push(r.url);
    if (net.offline) throw new TypeError('offline');
    return `net:${r.url}`;
  };
  vm.runInNewContext(script, { self: scope, caches, Request, fetch, URL, Response: { error: () => 'error' } });
  /** What the worker answers for a request, or null when it lets the browser go to the network.
   * @param {string} path
   * @param {{ method?: string, mode?: string }} [o]
   */
  const request = async (path, o = {}) => {
    /** @type {Promise<unknown> | null} */
    let answer = null;
    const event = {
      request: {
        method: o.method ?? 'GET',
        url: path.startsWith('http') ? path : ORIGIN + path,
        mode: o.mode ?? 'cors',
      },
      respondWith: (/** @type {Promise<unknown>} */ p) => {
        answer = p;
      },
    };
    handlers.fetch?.(event);
    return answer === null
      ? null
      : await answer.catch((/** @type {{ message: unknown }} */ e) => `rejected:${e.message}`);
  };
  /** @param {string} name */
  const lifecycle = async name => {
    let done = Promise.resolve();
    handlers[name]?.({ waitUntil: (/** @type {Promise<void>} */ p) => (done = p) });
    await done;
  };
  return { handlers, store, scope, net, request, lifecycle };
}

test('offline start of the installed app', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { setConfig } = _req('src/infra/config.js');
  t.after(async () => {
    setConfig(null);
    await S.testData()
      .pool.end()
      .catch(() => {});
  });
  const srv = testServer(_req, { t });
  /** @param {string} path */
  const get = async path => {
    const r = await fetch(srv.base + path);
    return {
      status: r.status,
      type: r.headers.get('content-type'),
      cache: r.headers.get('cache-control'),
      text: await r.text(),
    };
  };

  const sw = await get('/sw.js');
  const page = await get('/');
  const asset = /src="(\/js\/app\.bundle\.js\?v=[^"]+)"/.exec(page.text)?.[1];

  await t.test('GET /sw.js: JavaScript, never from the HTTP cache, with the stamped bundle of the page', () => {
    assert.equal(sw.status, 200);
    assert.match(sw.type ?? '', /javascript/);
    assert.equal(sw.cache, 'no-cache');
    assert.ok(asset, 'the page has a stamped bundle');
    assert.ok(sw.text.includes(JSON.stringify(asset)), 'the worker keeps the bundle the page loads');
    assert.doesNotMatch(page.text, /data-sw="off"/);
  });

  await t.test('the worker answers only a failed navigation to / and its own assets', async () => {
    const w = workerScope(sw.text);
    await w.lifecycle('install');
    const [cache] = [...w.store.values()];
    assert.ok(cache.has('/') && cache.has(asset), [...cache.keys()].join(', '));
    assert.ok(![...cache.keys()].some(k => /^\/(api|share)/.test(k)), 'nothing of the API or a share cached');

    assert.equal(await w.request('/', { mode: 'navigate' }), `net:${ORIGIN}/`, 'online the server answers');
    assert.equal(await w.request(asset), `cache:${asset}`);
    for (const [path, o] of /** @type {[string, { mode?: string, method?: string }][]} */ ([
      ['/api/v2/sets', {}],
      ['/api/v2/auth/me', {}],
      ['/share', { mode: 'navigate' }],
      ['/images/sets/1.jpg', {}],
      ['/js/app.bundle.js?v=old', {}],
      [asset, { method: 'POST' }],
      ['https://elsewhere.example/', { mode: 'navigate' }],
    ]))
      assert.equal(await w.request(path, o), null, `${o.mode ?? o.method ?? 'GET'} ${path} answered`);
    w.net.offline = true;
    assert.equal(await w.request('/', { mode: 'navigate' }), 'cache:/', 'offline the kept start page');
    assert.equal(
      await w.request('/reset?token=x', { mode: 'navigate' }),
      'cache:/',
      'offline every page of the app starts from the kept shell',
    );
    assert.equal(await w.request('/share', { mode: 'navigate' }), null, 'the guest page keeps its own');
    assert.equal(await w.request('/api/v2/sets'), null, 'offline the API still goes to the network');
  });

  await t.test("the worker keeps the app's chunks", async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const chunks = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'dist', 'public', 'js', 'precache.json'), 'utf8'),
    );
    assert.ok(chunks.length > 3, `the build lists the chunks: ${chunks.length}`);
    const w = workerScope(sw.text);
    await w.lifecycle('install');
    const [cache] = [...w.store.values()];
    for (const c of chunks) assert.ok(cache.has(c), `the worker keeps the app's chunks: ${c}`);
    w.net.offline = true;
    assert.equal(await w.request(chunks[0]), `cache:${chunks[0]}`, 'offline a chunk comes from the cache');
  });

  await t.test('a new version clears the old cache, not the caches of others', async () => {
    const w = workerScope(sw.text);
    w.store.set('bim-shell-0000000000000000', new Map());
    w.store.set('pdfjs', new Map());
    await w.lifecycle('install');
    await w.lifecycle('activate');
    const names = [...w.store.keys()];
    assert.equal(names.filter(n => n.startsWith('bim-shell-')).length, 1, names.join(', '));
    assert.ok(names.includes('pdfjs'));
  });

  await t.test('SERVICE_WORKER=0: a worker that empties its caches and unregisters, the page says off', async () => {
    setConfig({ serviceWorker: false });
    try {
      const kill = await get('/sw.js');
      assert.equal(kill.cache, 'no-cache');
      const w = workerScope(kill.text);
      w.store.set('bim-shell-1234', new Map([['/', 'cached']]));
      w.store.set('pdfjs', new Map());
      await w.lifecycle('install');
      await w.lifecycle('activate');
      assert.equal(w.scope.unregistered, true);
      assert.deepEqual([...w.store.keys()], ['pdfjs']);
      assert.equal(w.handlers.fetch, undefined, 'it answers nothing');
      assert.match((await get('/')).text, /<html[^>]*data-sw="off"/);
    } finally {
      setConfig(null);
    }
  });

  await t.test('the page registers /sw.js, and with data-sw="off" removes every worker instead', async () => {
    /** @param {boolean} off */
    const run = async off => {
      const calls = { registered: /** @type {unknown[]} */ ([]), unregistered: 0 };
      const w = moduleWindow(
        { offline: 'generic/offline-start.js' },
        { html: `<!doctype html><html${off ? ' data-sw="off"' : ''}><body></body></html>` },
      );
      Object.defineProperty(w.navigator, 'serviceWorker', {
        value: {
          register: async (/** @type {string} */ url, /** @type {{ scope: unknown }} */ o) =>
            calls.registered.push([url, o.scope]),
          getRegistrations: async () => [1, 2].map(() => ({ unregister: async () => calls.unregistered++ })),
        },
      });
      w.__modules.offline.offlineStart();
      await new Promise(r => setTimeout(r, 10));
      return calls;
    };
    assert.deepEqual(await run(false), { registered: [['/sw.js', '/']], unregistered: 0 });
    assert.deepEqual(await run(true), { registered: [], unregistered: 2 });
  });
});
