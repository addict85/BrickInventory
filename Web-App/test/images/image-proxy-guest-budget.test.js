/**
 * A guest's image fetches count against the share (res.locals.imageBudgetKey, set by loginOrGuest
 * in src/shares/http/guestGuard.ts), not against the owner's own image quota: a guest loop
 * reaches 429 for itself while the owner keeps fetching.
 *
 * Counter-check: in passThroughImage() the key back to `konto:${proxyUserId}` alone → red: “the
 * owner's quota stays untouched by the guest” (the owner's next fetch is 429).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

// One fetch at the CDN per minute: both probes stay above the throttle and need no network.
process.env.IMAGE_FETCHES_PER_MINUTE = '1';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
S.replaceServices('images', { setNumberInScope: async () => true });

test('guest image fetches count against the share', async t => {
  const express = require('express');
  const passThroughImage = (/** @type {unknown[]} */ ...a) =>
    _req('src/images/http/imageProxy.js').passThroughImage(S.testServices(), ...a);
  const { countRequest } = _req('src/account/credentials/loginLimiter.js');
  const OWNER = 900_000 + (process.pid % 1000);
  const SHARE = `share:${process.pid}`;

  const app = express();
  app.get('/guest', (req, res) => {
    res.locals.imageUser = OWNER;
    res.locals.imageBudgetKey = SHARE;
    return passThroughImage(req, res);
  });
  const server = app.listen(0);
  t.after(() => server.close());
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const url = `https://cdn.rebrickable.com/media/sets/5${process.pid}-1.jpg`;

  await t.test('a used-up share answers 429', async () => {
    await countRequest('bild-abruf', SHARE, 60_000);
    const r = await fetch(`http://127.0.0.1:${port}/guest?url=${encodeURIComponent(url)}`);
    await r.arrayBuffer();
    assert.equal(r.status, 429);
  });

  await t.test("the owner's quota stays untouched by the guest", async () => {
    const owner = await countRequest('bild-abruf', `konto:${OWNER}`, 60_000);
    assert.equal(owner.count, 1, 'the guest counted against the owner');
  });
});
