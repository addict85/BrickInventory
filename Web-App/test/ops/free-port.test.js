/**
 * The port for a server in another process: no listen(0) of a parallel test file may get it before the
 * child binds it, or the test measures the other file's server.
 *
 * Counter-checks (measured 28.12.2026, each alone):
 *   A  freePort() taking its port from listen(0) → red “the port lies outside what listen(0) hands out”
 *   B  freePort() returning a port without the look whether it is free → red “a taken port is passed over”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const { freePort, portOf } = require('../helpers/server');

test('the port lies outside what listen(0) hands out', async t => {
  /** @type {number[]} */
  const handedOut = [];
  for (let i = 0; i < 50; i++) {
    const s = net.createServer();
    await new Promise(r => s.listen(0, () => r(null)));
    t.after(() => s.close());
    handedOut.push(portOf(s));
  }
  const lowest = Math.min(...handedOut);
  for (let i = 0; i < 50; i++) assert.ok((await freePort()) < lowest);
});

test('a taken port is passed over', async t => {
  const taken = await freePort();
  const s = net.createServer();
  await new Promise(r => s.listen(taken, () => r(null)));
  t.after(() => s.close());
  const real = crypto.randomInt;
  let asked = 0;
  t.mock.method(crypto, 'randomInt', (/** @type {number} */ from, /** @type {number} */ to) =>
    asked++ === 0 ? taken : real(from, to),
  );
  assert.notEqual(await freePort(), taken);
  assert.ok(asked > 1);
});
