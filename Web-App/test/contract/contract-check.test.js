/**
 * Checking the responses against the contract (src/http/contractRouter.ts):
 * in tests a deviating 2xx response becomes a 500 with the deviations;
 * an input violating the contract is already 400 before the route (checkInput,
 * also in production, see test/contract/input-contract-db.test.js); in production
 * (CHECK_CONTRACT not 1) the response goes out unchecked.
 *
 * Counter-checks (measured 31.10.2026):
 *   A  in checkContract() `pruefe('Antwort', …)` commented out → red: “a deviating response becomes a 500” (200 instead of 500)
 *   B  the query of k.checkContract in checkContract() removed → red: “in production
 *      the response goes out unchecked” (500 instead of 200)
 *   C  in checkContract() `res.statusCode < 300` omitted → red: “an
 *      error response is not checked against the success schema”
 *   E  in responseAgainstContract() again `|| !config().checkContract` per request →
 *      red: “the check is decided when the app is built” (200 instead of 500)
 *   D  the line `pruefe('Fehlerantwort', …)` deleted → red: “an error response without a code becomes a 500” (404 instead of 500; measured 05.11.2026)
 *   F  (17.12.2026) in sampleContract() `mismatches.inc` removed → red: “a sampled deviation is counted and
 *      logged once, the response stays”; `send(body)` moved behind the check with a 500 on deviation → red: the same
 *   G  (17.12.2026) `random() >= rate` turned into `random() > rate` → red: “a sample rate of 0 checks nothing”
 *   H  (18.12.2026) in sampleContract() the check `chars > maxChars` removed → red: “a sampled response above
 *      the size limit is not checked” (one mismatch counted)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const _req = require('../helpers/sources').buildAndRequire();
const { portOf } = require('../helpers/server');
const { contractRouter: contractRouterFn, checkContract } = _req('src/http/contractRouter.js');
const { sampleContract } = _req('src/http/contractResponses.js');
const { renderMetrics } = _req('src/infra/metrics.js');
const { log } = _req('src/infra/log.js');
const { config, setConfig } = _req('src/infra/config.js');

/** A router with real contract keys that answers whatever the test wants.
 * @param {import('node:test').TestContext} t
 * @param {{ status?: number, body?: unknown }} answers
 */
function server(t, answers, check = checkContract(config())) {
  // The admin route needs guards; here they let everything through, the check of the response is the subject.
  /** @param {unknown} _q @param {unknown} _s @param {import('express').NextFunction} next */
  const pass = (_q, _s, next) => next();
  const router = contractRouterFn('/api/v2/auth', { login: pass, admin: pass });
  router.endpoint(
    'GET /api/v2/auth/registration-status',
    (/** @type {unknown} */ _req, /** @type {import('express').Response} */ res) =>
      res.status(answers.status ?? 200).json(answers.body),
  );
  router.endpoint(
    'PUT /api/v2/auth/users/:id/admin',
    // The route takes an administrator's step-up; the stub counts it as proven, the input check is the subject.
    (/** @type {unknown} */ _req, /** @type {import('express').Response} */ res) => {
      res.locals.stepUp = 'checked';
      res.json({ success: true });
    },
  );
  const app = express();
  app.use(express.json());
  // Like startup/app.ts: the response check sits in front of the routers.
  if (check) app.use(check);
  app.use('/api/v2/auth', router);
  const srv = app.listen(0);
  t.after(() => new Promise(r => srv.close(r)));
  return `http://127.0.0.1:${portOf(srv)}/api/v2/auth`;
}

test('a deviating response becomes a 500', async t => {
  const basis = server(t, { body: { enabled: 'ja' } });
  const r = await fetch(`${basis}/registration-status`);
  assert.equal(r.status, 500);
  const j = await r.json();
  assert.equal(j.code, 'contract_violated');
  assert.match(j.deviations.join(), /response enabled/);
});

test('a response matching the contract goes out unchanged', async t => {
  const basis = server(t, { body: { enabled: true } });
  const r = await fetch(`${basis}/registration-status`);
  assert.deepEqual([r.status, await r.json()], [200, { enabled: true }]);
});

test('an input violating the contract does not reach the route', async t => {
  const basis = server(t, {});
  /** @param {unknown} body */
  const sendIt = body =>
    fetch(`${basis}/users/7/admin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal((await sendIt({ is_admin: true })).status, 200);
  const r = await sendIt({ is_admin: 'vielleicht' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /is_admin/);
});

test('an error response is not checked against the success schema', async t => {
  const basis = server(t, { status: 404, body: { success: false, error: 'weg', code: 'x' } });
  assert.equal((await fetch(`${basis}/registration-status`)).status, 404);
});

test('an error response without a code becomes a 500', async t => {
  const basis = server(t, { status: 404, body: { success: false, error: 'Endpoint nicht gefunden' } });
  const r = await fetch(`${basis}/registration-status`);
  assert.equal(r.status, 500);
  assert.match((await r.json()).deviations.join(), /error response code/);
});

test('in production the response goes out unchecked', async t => {
  setConfig({ checkContract: false });
  t.after(() => setConfig(null));
  const basis = server(t, { body: { enabled: 'ja' } });
  const r = await fetch(`${basis}/registration-status`);
  assert.deepEqual([r.status, await r.json()], [200, { enabled: 'ja' }]);
});

test('the check is decided when the app is built', async t => {
  const basis = server(t, { body: { enabled: 'ja' } });
  setConfig({ checkContract: false });
  t.after(() => setConfig(null));
  assert.equal((await fetch(`${basis}/registration-status`)).status, 500);
});

/** The counter value for the route, 0 before the first deviation. */
async function mismatchCount() {
  const line = (await renderMetrics())
    .split('\n')
    .find((/** @type {string} */ l) =>
      l.startsWith('contract_response_mismatch_total{route="GET /api/v2/auth/registration-status"}'),
    );
  return line ? Number(line.split(' ').at(-1)) : 0;
}

/** The warnings of the sampler while `run` lasts; setImmediate in the sampler has run by the end.
 * @param {import('node:test').TestContext} t
 * @param {() => Promise<void>} run
 */
async function warnings(t, run) {
  /** @type {string[]} */
  const seen = [];
  t.mock.method(log, 'warn', (/** @type {string} */ m) => seen.push(m));
  await run();
  await new Promise(r => setImmediate(r));
  return seen.filter(m => m.includes('[contract]'));
}

test('a sampled deviation is counted and logged once, the response stays', async t => {
  const basis = server(
    t,
    { body: { enabled: 'ja' } },
    sampleContract(1, () => 0),
  );
  const before = await mismatchCount();
  const logged = await warnings(t, async () => {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${basis}/registration-status`);
      assert.deepEqual([r.status, await r.json()], [200, { enabled: 'ja' }]);
    }
  });
  assert.equal((await mismatchCount()) - before, 2);
  assert.equal(logged.length, 1, logged.join('\n'));
  assert.match(logged[0] ?? '', /registration-status: response enabled/);
});

test('a sample rate of 0 checks nothing', async t => {
  const basis = server(
    t,
    { body: { enabled: 'ja' } },
    sampleContract(0, () => 0),
  );
  const before = await mismatchCount();
  const logged = await warnings(t, async () => {
    assert.equal((await fetch(`${basis}/registration-status`)).status, 200);
  });
  assert.deepEqual([(await mismatchCount()) - before, logged], [0, []]);
});

test('a sampled response above the size limit is not checked', async t => {
  // The 16 characters of `{"enabled":"ja"}` are above a limit of 10: skipped, although it deviates.
  const basis = server(
    t,
    { body: { enabled: 'ja' } },
    sampleContract(1, () => 0, Date.now, 10),
  );
  const before = await mismatchCount();
  const logged = await warnings(t, async () => {
    const r = await fetch(`${basis}/registration-status`);
    assert.deepEqual([r.status, await r.json()], [200, { enabled: 'ja' }]);
  });
  assert.deepEqual([(await mismatchCount()) - before, logged], [0, []]);
});
