/**
 * A session question without an answer does not show the login form, and a throttled one (429) says
 * when to try again, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  checkAuth() without the check for `loggedIn` → red: “session unresolved” (login form visible)
 *   B  (13.11.2026) sessionUnresolved() without its own branch for 429 → red: “session unresolved” (title
 *      „Anmeldung konnte nicht geprüft werden“, text with minutes and seconds)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/**
 * Requests whose URL contains `contains` are answered by `tun(requestId)` (CDP Fetch); the end comes back.
 * @param {{ contains: string, tun: (id: string) => Promise<unknown> }[]} rules
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function intercept(b, rules) {
  await b.tab('Fetch.enable', {
    patterns: rules.map(r => ({ urlPattern: `*${r.contains}*`, requestStage: 'Request' })),
  });
  const listener = (/** @type {import('../helpers/app-browser').CdpEvent} */ d) => {
    if (d.method !== 'Fetch.requestPaused') return;
    const r = rules.find(x => d.params.request.url.includes(x.contains));
    (r ? r.tun(d.params.requestId) : b.tab('Fetch.continueRequest', { requestId: d.params.requestId })).catch(() => {});
  };
  b.listener.push(listener);
  return async () => {
    b.listener.splice(b.listener.indexOf(listener), 1);
    await b.tab('Fetch.disable');
  };
}
/**
 * @param {string} id
 * @param {number} status
 * @param {unknown} body
 * @param {{ name: string; value: string; }[]} [head]
 * @param {import('../helpers/app-browser').App['b']} b
 */
const respond = (b, id, status, body, head = []) =>
  b.tab('Fetch.fulfillRequest', {
    requestId: id,
    responseCode: status,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, ...head],
    body: Buffer.from(JSON.stringify(body)).toString('base64'),
  });

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function sessionUnresolved(_t, a) {
  const { b, until } = a;
  let type = '429';
  const out = await intercept(b, [
    {
      contains: '/api/v2/auth/me',
      tun: id =>
        type === '429'
          ? respond(
              b,
              id,
              429,
              {
                success: false,
                code: 'too_many_requests',
                error: 'Zu viele Anfragen — bitte in 1 Min. erneut versuchen',
              },
              [{ name: 'Retry-After', value: '40' }],
            )
          : type === 'network'
            ? b.tab('Fetch.failRequest', { requestId: id, errorReason: 'InternetDisconnected' })
            : b.tab('Fetch.continueRequest', { requestId: id }),
    },
  ]);
  try {
    await b.tab('Page.reload');
    await until(
      `!document.getElementById('start-offline')?.hidden && !!document.getElementById('start-offline')`,
      'Kasten',
      200,
    );
    const row = await b.evaluate(`({ mask: getComputedStyle(document.getElementById('login-screen')).display,
      app: getComputedStyle(document.getElementById('app')).display, title: ${text('#start-offline-title')},
      text: ${text('#start-offline-text')}, button: document.getElementById('start-again').checkVisibility() })`);
    assert.equal(row.mask, 'none', 'login form despite a valid session');
    assert.equal(row.app, 'none');
    // Throttled: an own title and only one time statement (UI check 22, N4).
    assert.equal(row.title, 'Zu viele Anfragen');
    assert.match(row.text, /^Der Server nimmt gerade keine weiteren Anfragen an\. Neuer Versuch in (40|39|38) s\.$/);
    assert.equal(row.button, true, '„Erneut versuchen“ is missing');
    type = 'network';
    await b.evaluate(`document.getElementById('start-again').click(); true`);
    await until(`/Server nicht erreichbar/.test(${text('#start-offline-title')})`, 'Grund: kein Netz');
    assert.equal(await b.evaluate(`getComputedStyle(document.getElementById('login-screen')).display`), 'none');
    type = 'through';
    await b.evaluate(`document.getElementById('start-again').click(); true`);
    await until(
      `getComputedStyle(document.getElementById('app')).display !== 'none' && document.getElementById('start-offline').hidden`,
      'App nach dem neuen Versuch',
      200,
    );
  } finally {
    await out();
  }
}

test('session unresolved', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['session unresolved', sessionUnresolved]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
