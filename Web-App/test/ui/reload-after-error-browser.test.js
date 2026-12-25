/**
 * After a failed load the wishlist and the minifigures load again instead of keeping the error, with a
 * skeleton while they load, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  wanted.js again with the selector `.mk-row, .empty-state` → red: “reload after an error” (wishlist)
 *   B  loadMinifigs() without the skeleton → red: same place (figures)
 */
const test = require('node:test');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
const NETWORK = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
const CACHE_CLEAR = `Object.keys(sessionStorage).filter(k => k.startsWith('bim_api:')).forEach(k => sessionStorage.removeItem(k)); true`;
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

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
/** @param {number} ms
 * @param {import('../helpers/app-browser').App['b']} b
 */
const subsequent = (b, ms) => (/** @type {string} */ id) =>
  new Promise(r => setTimeout(r, ms)).then(() => b.tab('Fetch.continueRequest', { requestId: id }));

/** First offline into the error state, then slowly on the network: during the new attempt the skeleton stands there.
 * @param {string} tab
 * @param {string} target
 * @param {string} path
 * @param {import('../helpers/app-browser').App['b']} b
 * @param {import('../helpers/app-browser').App['until']} until
 */
async function newAfterError(b, until, tab, target, path) {
  await b.evaluate(CACHE_CLEAR);
  await b.tab('Network.emulateNetworkConditions', { offline: true, ...NETWORK });
  let out = async () => {};
  try {
    await switchTab(b, tab);
    await until(`!!document.querySelector('${target} .error-state')`, `${tab}: Fehlerzustand`);
    out = await intercept(b, [{ contains: path, tun: subsequent(b, 3000) }]);
  } finally {
    await b.tab('Network.emulateNetworkConditions', { offline: false, ...NETWORK });
  }
  try {
    await b.evaluate(`document.querySelector('${target} .error-state [data-click]')?.click(); true`);
    await until(
      `!document.querySelector('${target} .error-state') && !!document.querySelector('${target} [aria-busy="true"]')`,
      `${tab}: Gerüst statt altem Fehler`,
      25,
    );
    await until(
      `!document.querySelector('${target} [aria-busy="true"], ${target} .error-state')`,
      `${tab}: geladen`,
      100,
    );
  } finally {
    await out();
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function reloadAfterError(_t, a) {
  await newAfterError(a.b, a.until, 'wanted', '#mk-list', '/api/v2/wanted?');
  await newAfterError(a.b, a.until, 'minifigs', '#figs-list', '/api/v2/minifigs?');
}

test('reload after an error', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['reload after an error', reloadAfterError]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
