/**
 * The LEGO gift card balance (src/vouchers/balanceLookup.ts) against a recorded lego.com: the
 * session from page and login, the token from cookie or body, the retry after an expired token,
 * bot protection at every step, and that card number and PIN never reach a message.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  fetchBalance() retries a 401 for a session it just built → red “an expired token …”
 *   B  queryBalance() without redact() on a foreign error → red “errors never carry …” (PIN in message)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const b = dist('src/vouchers/balanceLookup.js');

const NOW = Date.UTC(2026, 11, 19, 12);
const jwt = (/** @type {number} */ expMs) =>
  `h.${Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000) })).toString('base64url')}.s`;
const NUMBER = '6061234567891234';
const PIN = '4321';

/**
 * A lego.com whose answers are functions per step; each returns { status, body, cookies }.
 * @param {Record<string, any>} o
 */
function lego(o = {}) {
  /** @type {{ url: string, init: any }[]} */
  const calls = [];
  const fetch = async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
    calls.push({ url, init });
    const step = url.includes('giftCardBalanceQuery') ? 'balance' : url.includes('/Login') ? 'login' : 'page';
    const n = calls.filter(
      c => (c.url.includes('giftCardBalanceQuery') ? 'balance' : c.url.includes('/Login') ? 'login' : 'page') === step,
    ).length;
    const a = (o[step] ?? defaults[step])(n, init);
    if (a instanceof Error) throw a;
    return {
      ok: a.status >= 200 && a.status < 300,
      status: a.status,
      text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {})),
      json: async () => (typeof a.body === 'string' ? JSON.parse(a.body) : a.body),
      headers: a.noCookieApi ? {} : { getSetCookie: () => a.cookies ?? [] },
    };
  };
  return { calls, fetch };
}
/** @type {Record<string, (n: number, init: any) => any>} */
const defaults = {
  page: () => ({ status: 200, cookies: ['bm=abc; Path=/', 'broken'] }),
  login: () => ({ status: 200, cookies: [`gqauth=${jwt(NOW + 3_600_000)}; Path=/`] }),
  balance: () => ({
    status: 200,
    body: { data: { giftCard: { balance: { centAmount: 2550, currencyCode: 'CHF', formattedAmount: 'CHF 25.50' } } } },
  }),
};

test('a balance in cents from a fresh session; a stored one is reused until shortly before expiry', async () => {
  const store = new Map();
  const site = lego();
  const r = await b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW });
  assert.deepEqual(r, { amount: 25.5, currency: 'CHF', formatted: 'CHF 25.50' });
  const query = site.calls.at(-1);
  assert.match(query?.init.headers.cookie, /locale=de-CH; country=CH; bm=abc; gqauth=/);
  assert.equal(JSON.parse(query?.init.body).variables.cardNumber, NUMBER);
  await b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW + 30 * 60_000 });
  assert.equal(site.calls.filter(c => c.url.includes('/Login')).length, 1);
  await b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW + 56 * 60_000 });
  assert.equal(site.calls.filter(c => c.url.includes('/Login')).length, 2);
});

test('the token from the login body; a rejected or empty login names why', async () => {
  const token = jwt(NOW + 3_600_000);
  const fromBody = lego({ login: () => ({ status: 200, body: { data: { login: token } }, noCookieApi: true }) });
  const store = new Map();
  await b.fetchBalance(store, NUMBER, PIN, { locale: 'fr-FR', fetch: fromBody.fetch, now: NOW });
  assert.equal(store.get('fr-FR').token, token);
  assert.match(fromBody.calls.at(-1)?.init.headers.cookie, /locale=fr-FR; country=FR/);
  const rejected = lego({ login: () => ({ status: 200, body: { errors: [{ message: 'blocked' }, {}] } }) });
  await assert.rejects(
    b.fetchBalance(new Map(), NUMBER, PIN, { fetch: rejected.fetch, now: NOW }),
    /Login: blocked; \?/,
  );
  const empty = lego({ login: () => ({ status: 500, body: 'not json' }) });
  await assert.rejects(
    b.fetchBalance(new Map(), NUMBER, PIN, { fetch: empty.fetch, now: NOW }),
    /No guest token received \(login HTTP 500\)/,
  );
  const page = lego({ page: () => ({ status: 500 }) });
  await assert.rejects(
    b.fetchBalance(new Map(), NUMBER, PIN, { fetch: page.fetch, now: NOW }),
    /could not be loaded \(HTTP 500\)/,
  );
});

test('an expired token is renewed once, only for a session from the store', async () => {
  const store = new Map();
  const site = lego({ balance: (/** @type {number} */ n) => (n === 2 ? { status: 401 } : defaults.balance(n, {})) });
  await b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW });
  const r = await b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW });
  assert.equal(r.amount, 25.5);
  assert.equal(site.calls.filter(c => c.url.includes('/Login')).length, 2);
  const fresh = lego({ balance: () => ({ status: 401 }) });
  await assert.rejects(b.fetchBalance(new Map(), NUMBER, PIN, { fetch: fresh.fetch, now: NOW }), /Not logged in/);
  assert.equal(fresh.calls.filter(c => c.url.includes('/Login')).length, 1);
  const unauthorized = lego({ balance: () => ({ status: 200, body: { errors: [{ message: 'Unauthorized' }] } }) });
  await assert.rejects(b.fetchBalance(new Map(), NUMBER, PIN, { fetch: unauthorized.fetch, now: NOW }), /Unauthorized/);
});

test('bot protection at page, login or query discards the session', async () => {
  for (const step of ['page', 'login', 'balance']) {
    const store = new Map([['de-CH', { token: jwt(NOW + 3_600_000), cookies: new Map(), expiry: NOW - 1 }]]);
    const site = lego({ [step]: () => ({ status: step === 'balance' ? 429 : 403, body: 'slow down' }) });
    await assert.rejects(b.fetchBalance(store, NUMBER, PIN, { fetch: site.fetch, now: NOW }), b.BotProtection);
    assert.equal(store.size, 0, step);
  }
});

test('errors never carry card number or PIN; a response without balance is an error', async () => {
  const echo = lego({ balance: () => ({ status: 400, body: `card ${NUMBER} pin ${PIN} invalid` }) });
  await assert.rejects(
    b.fetchBalance(new Map(), NUMBER, PIN, { fetch: echo.fetch, now: NOW }),
    (/** @type {Error} */ e) => {
      assert.equal(e.message, 'HTTP 400: card …1234 pin … invalid');
      return true;
    },
  );
  const gql = lego({ balance: () => ({ status: 200, body: { errors: [{ message: `bad pin ${PIN}` }] } }) });
  await assert.rejects(b.fetchBalance(new Map(), NUMBER, PIN, { fetch: gql.fetch, now: NOW }), {
    message: 'bad pin …',
  });
  const none = lego({
    balance: () => ({ status: 200, body: { data: { giftCard: { balance: { centAmount: 'x' } } } } }),
  });
  await assert.rejects(b.fetchBalance(new Map(), NUMBER, PIN, { fetch: none.fetch, now: NOW }), /No balance given/);
  const bare = lego({
    balance: () => ({ status: 200, body: { data: { giftCard: { balance: { centAmount: 100 } } } } }),
  });
  assert.deepEqual(await b.fetchBalance(new Map(), NUMBER, PIN, { fetch: bare.fetch, now: NOW }), {
    amount: 1,
    currency: '',
    formatted: null,
  });
  assert.equal(b.redact('x', '12', null), 'x');
  // A token without a readable expiry is rebuilt every time.
  const odd = lego({ login: () => ({ status: 200, cookies: ['gqauth=a.b.c'] }) });
  const store = new Map();
  await b.fetchBalance(store, NUMBER, PIN, { fetch: odd.fetch, now: NOW });
  assert.equal(store.get('de-CH').expiry, 0);
});

test('countries: the currency picks one, only listed ones are allowed', () => {
  assert.deepEqual(['CHF', 'EUR', 'GBP', 'USD', 'JPY', null].map(b.countryForCurrency), [
    'de-CH',
    'de-DE',
    'en-GB',
    'en-US',
    'de-CH',
    'de-CH',
  ]);
  assert.deepEqual(
    [b.countryAllowed('it-IT'), b.countryAllowed('xx-XX'), b.countryAllowed(null)],
    [true, false, false],
  );
});
