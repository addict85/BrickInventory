/**
 * Clearing the price cache without a known number says what it deletes instead of „Löscht 0 …“, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  settings.js again with `z?.prices || 0` without a substitute text → red: “clearing without a number”
 *      („Löscht 0 …“)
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
async function clearWithoutNumber(_t, a) {
  const { b, until } = a;
  const out = await intercept(b, [
    {
      contains: '/api/v2/admin/cache-stats',
      tun: id => respond(b, id, 503, { success: false, error: 'Server ausgelastet' }),
    },
  ]);
  try {
    // The button is on the administration page, which comes with its part.
    await a.openView('settings', 'verwaltung');
    await until(`!!document.getElementById('btn-clr-prices')`, 'Verwaltung');
    await b.evaluate(`document.getElementById('btn-clr-prices').click(); true`);
    await until(`getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`, 'Rückfrage');
    const msg = await b.evaluate(text('#cd-msg'));
    assert.doesNotMatch(msg, /\b0 gespeicherte/, 'unknown number as 0');
    assert.match(msg, /^Löscht alle gespeicherten Marktpreise\./);
  } finally {
    await b.evaluate(`document.getElementById('cd-cancel').click(); true`);
    await out();
  }
}

test('clearing the price cache', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['clearing without a number', clearWithoutNumber]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
