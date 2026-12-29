/**
 * The Rebrickable key only goes to rebrickable.com — not even to another
 * host of the API list when a response points there with `next`.
 *
 * Counter-checks (measured on 08.11.2026):
 *   A  the check of `next` removed in fetchSetParts AND httpsGetRobust again with
 *      ALLOWED_API_HOSTS → red: “next on lego.brickinstructions.com …” (fetch with key seen)
 *   B  only the host choice in httpsGetRobust back to ALLOWED_API_HOSTS (next check stays)
 *      → red: “requests with a key only go to rebrickable.com; without a key the instruction images stay allowed” (the next check alone does not catch this path)
 *   C  in jobRows() the check of `next` removed AND jobGet() with ALLOWED_API_HOSTS → red: “a background
 *      run follows no next to another host”
 *   D  only the next check removed (host choice stays) → STAYS GREEN: the host choice alone
 *      holds back the key; the next check is the early, readable net in front of it.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL (the key lies in global_settings).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const { clientsAccess } = require('../helpers/https-stub');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();

test.after(async () => {
  await db.pool.end().catch(() => {});
});

/** @type {Array<{ url: string, head: Record<string, string> }>} */
const fetches = [];
let responseFor = (/** @type {string} */ _url) => ({ status: 404, body: '' });
// @ts-expect-error — dummy with exactly what src/infra/fetch.ts uses.
https.get = (url, opt, cb) => {
  fetches.push({ url: String(url), head: { .../** @type {Record<string, string>} */ (opt?.headers) } });
  const { status, body } = responseFor(String(url));
  const req = new EventEmitter();
  setImmediate(() => {
    const r = /** @type {any} */ (new EventEmitter());
    r.statusCode = status;
    r.headers = {};
    r.resume = () => {};
    r.destroy = () => {};
    /** @type {(res: unknown) => void} */ (cb)(r);
    setImmediate(() => {
      r.emit('data', Buffer.from(body));
      r.emit('end');
    });
  });
  return req;
};

test('the Rebrickable key stays with rebrickable.com', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const S = _req('src/settings/settings.js');
  const prior = await S.getGlobalSetting('rebrickable_api_key');
  await S.setGlobalSetting('rebrickable_api_key', 'geheim-123');
  t.after(async () => {
    if (prior) await S.setGlobalSetting('rebrickable_api_key', prior);
    else await S.deleteGlobalValues('rebrickable_api_key');
  });
  const { fetchSetParts, setParts } = require('../helpers/sources').testServices().externalSources.sources;
  // The transport is no longer in the services; its host choice is checked on the client itself.
  const { httpsGetRobust } = _req('clients/rebrickable.js').createRebrickable(clientsAccess());
  const withKey = () => fetches.filter(a => Object.keys(a.head).some(k => k.toLowerCase() === 'authorization'));

  await t.test('next on lego.brickinstructions.com is not followed', async () => {
    fetches.length = 0;
    responseFor = url =>
      url.includes('/lego/sets/')
        ? {
            status: 200,
            body: JSON.stringify({
              results: [{ part: { part_num: 'x' }, color: { id: 1 }, quantity: 1 }],
              next: 'https://lego.brickinstructions.com/x',
            }),
          }
        : { status: 200, body: '{}' };
    await fetchSetParts('10294-1');
    assert.ok(fetches.length >= 1, 'the dummy saw no fetch — the counter-check would prove nothing');
    assert.deepEqual(
      fetches.filter(a => new URL(a.url).hostname !== 'rebrickable.com').map(a => a.url),
      [],
      'a fetch went to another host',
    );
  });

  await t.test('next on rebrickable.com is still followed', async () => {
    fetches.length = 0;
    responseFor = url =>
      url.includes('page=2')
        ? {
            status: 200,
            body: JSON.stringify({ results: [{ part: { part_num: 'b' }, color: { id: 1 }, quantity: 1 }], next: null }),
          }
        : {
            status: 200,
            body: JSON.stringify({
              results: [{ part: { part_num: 'a' }, color: { id: 1 }, quantity: 1 }],
              next: 'https://rebrickable.com/api/v3/lego/sets/10294-1/parts/?page=2',
            }),
          };
    const r = await fetchSetParts('10294-1');
    assert.equal(r.parts.length, 2, 'the second page is missing');
  });

  await t.test('a background run follows no next to another host', async () => {
    fetches.length = 0;
    responseFor = url =>
      url.includes('/lego/sets/')
        ? {
            status: 200,
            body: JSON.stringify({
              results: [{ part: { part_num: 'x' }, color: { id: 1 }, quantity: 1 }],
              next: 'https://lego.brickinstructions.com/x',
            }),
          }
        : { status: 200, body: '{}' };
    const parts = [];
    for await (const p of setParts('10294-1')) parts.push(p);
    assert.equal(parts.length, 1, 'the first page is missing — the counter-check would prove nothing');
    assert.deepEqual(
      fetches.filter(a => new URL(a.url).hostname !== 'rebrickable.com').map(a => a.url),
      [],
      'the fetch with a key went out',
    );
  });

  await t.test(
    'requests with a key only go to rebrickable.com; without a key the instruction images stay allowed',
    async () => {
      fetches.length = 0;
      responseFor = () => ({ status: 200, body: '{}' });
      await httpsGetRobust('https://lego.brickinstructions.com/instructions/60000/60391/001.jpg', {}, 3000);
      assert.equal(fetches.length, 1, 'the instruction images without a key must keep working');
      fetches.length = 0;
      await httpsGetRobust('https://lego.brickinstructions.com/x', { Authorization: 'key geheim-123' }, 3000).catch(
        () => /** @type {null} */ (null),
      );
      assert.deepEqual(withKey(), [], 'a fetch with a key went to brickinstructions.com');
    },
  );
});
