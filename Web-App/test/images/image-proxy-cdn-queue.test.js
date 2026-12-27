/**
 * CDN fetches of the image proxy wait in a queue per account instead of failing on a minute budget: six at a
 * time, the newest waiting request first, a request whose client left is dropped, and beyond the waiting room
 * the oldest one gets 503 with a short Retry-After. The CDN is helpers/https-stub.js and holds every answer
 * until the test releases it.
 *
 * Counter-checks (07.12.2026, each alone, measured red):
 *   A  CDN_QUEUE.running 100 (src/http/accountLimit.ts) → red “six at a time …” (nine at the CDN at once)
 *   B  q.waiting.shift() instead of pop() in the release → red “six at a time …” (q7 went next, not q9)
 *   C  `if (res.closed) return` after the queue removed (imageProxy.ts) → red “a request whose client left …”
 *      and “a client that left before its turn …” (they reached the CDN)
 *   D  whenClosed() only with res.once('close') → red “a client that left before its turn …” (slots leaked,
 *      the fresh requests never reached the CDN)
 *   E  the eviction in queueForCdnFetch removed → red “beyond the waiting room …” (no 503, the oldest waits)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-cdnqueue-'));
process.env.APP_ROOT = root;
process.env.IMAGE_FETCHES_PER_MINUTE = '100000';
const express = require('express');
const { buildAndRequire, testData, replaceServices, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { httpsStub } = require('../helpers/https-stub');
const { portOf } = require('../helpers/server');
const { until, sleep } = require('../helpers/time');

let slowCache = false;
replaceServices('images', {
  setNumberInScope: async () => false,
  // Holds the request before the queue, as the disk and database steps do under load.
  cacheHit: async () => {
    if (slowCache) await sleep(300);
    return /** @type {null} */ (null);
  },
});

/** Fixed here: taken from the module, a changed limit would pass unnoticed. */
const SIX = 6;
const WAITING_ROOM = 60;
let account = 900000 + (process.pid % 50000);
const app = express();
app.use((req, _res, next) => {
  /** @type {any} */ (req).session = { userId: account };
  next();
});
app.get('/p', (req, res) => _req('src/images/http/imageProxy.js').passThroughImage(testServices(), req, res));
const srv = app.listen(0);
/** @param {string} name */
const address = name =>
  `http://127.0.0.1:${portOf(srv)}/p?url=${encodeURIComponent(`https://cdn.rebrickable.com/media/parts/${name}.png`)}`;

test.after(async () => {
  srv.close();
  await testData()
    .pool?.end?.()
    .catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
});

test('the CDN queue of the image proxy', { concurrency: 1 }, async t => {
  const IMAGE = Buffer.alloc(400, 9);
  /** @type {{ name: string, answer?: () => void }[]} */
  const held = [];
  /** Once set, the CDN answers at once instead of holding. */
  let answering = false;
  await httpsStub(t, (call, res) => {
    const name = /\/parts\/([^.]+)\.png/.exec(call.path)?.[1] ?? '?';
    const answer = () => {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
      res.end(IMAGE);
    };
    held.push({ name, answer: answering ? undefined : answer });
    if (answering) answer();
  });
  const answerAll = () => {
    answering = true;
    for (const h of held) {
      h.answer?.();
      h.answer = undefined;
    }
  };
  t.beforeEach(() => {
    answering = false;
    held.length = 0;
    account++;
  });
  /** Starts a request; `settled` holds its status and headers once it has an answer.
   * @param {string} name
   * @param {AbortSignal} [signal]
   */
  const ask = (name, signal) => {
    const r = { status: 0, retryAfter: '', cache: '' };
    const done = fetch(address(name), { signal })
      .then(async x => {
        await x.arrayBuffer();
        Object.assign(r, {
          status: x.status,
          retryAfter: x.headers.get('retry-after') ?? '',
          cache: x.headers.get('cache-control') ?? '',
        });
      })
      .catch(() => {});
    return { r, done };
  };
  /** @param {string} prefix */
  const fill = async (prefix, n = SIX) => {
    const from = held.length;
    const asked = Array.from({ length: n }, (_, i) => ask(`${prefix}${i}`));
    assert.ok(await until(() => held.length >= from + n), `the first ${n} do not reach the CDN`);
    return asked;
  };

  await t.test('six at a time, and the newest waiting request goes next', async () => {
    const running = await fill('a');
    const waiting = [];
    for (const name of ['q7', 'q8', 'q9']) {
      waiting.push(ask(name));
      await sleep(60);
    }
    await sleep(200);
    assert.equal(held.length, SIX, `${held.map(h => h.name).join(',')} at the CDN at once`);
    held[0].answer();
    held[0].answer = undefined;
    assert.ok(await until(() => held.length > SIX), 'no slot passed on');
    assert.equal(held.at(-1)?.name, 'q9', 'not the newest waiting request went next');
    answerAll();
    await Promise.all([...running, ...waiting].map(x => x.done));
    assert.deepEqual(
      [...running, ...waiting].map(x => x.r.status),
      Array(SIX + 3).fill(200),
    );
  });

  await t.test('a request whose client left while waiting never reaches the CDN', async () => {
    const running = await fill('b');
    const leave = new AbortController();
    const gone = ask('left', leave.signal);
    await sleep(100);
    leave.abort();
    await sleep(100);
    answerAll();
    await Promise.all([...running, gone].map(x => x.done));
    await sleep(100);
    assert.deepEqual(
      held.filter(h => h.name === 'left'),
      [],
    );
  });

  await t.test('a client that left before its turn does not keep a slot', async () => {
    slowCache = true;
    try {
      const leave = new AbortController();
      const gone = Array.from({ length: SIX }, (_, i) => ask(`early${i}`, leave.signal));
      await sleep(80);
      leave.abort();
      await Promise.all(gone.map(x => x.done));
      // Their responses closed while they were still before the queue.
      await sleep(400);
      assert.deepEqual(
        held.map(h => h.name),
        [],
        'requests whose client had left reached the CDN',
      );
      const fresh = await fill('c');
      answerAll();
      await Promise.all(fresh.map(x => x.done));
      assert.deepEqual(
        fresh.map(x => x.r.status),
        Array(SIX).fill(200),
      );
    } finally {
      slowCache = false;
    }
  });

  await t.test('beyond the waiting room the oldest gives way with 503 and a short Retry-After', async () => {
    const running = await fill('d');
    const oldest = ask('oldest');
    await sleep(60);
    const rest = [];
    for (let i = 0; i < WAITING_ROOM; i++) rest.push(ask(`w${i}`));
    await oldest.done;
    assert.equal(oldest.r.status, 503);
    assert.equal(oldest.r.retryAfter, '2');
    assert.match(oldest.r.cache, /no-store/);
    answerAll();
    await Promise.all([...running, ...rest].map(x => x.done));
  });
});
