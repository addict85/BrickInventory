/**
 * A throttled request (429) is reported as a toast with its close button in the corner, and a tab change
 * loads nothing twice, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  without the 429 branch in clearerReason() → red: “throttle” (text);
 *      .toast-close without position:absolute → red: same place (✕ 65 px below the top edge)
 *   B  again loadGallery() and loadStats() on tab change → red: “throttle” (twice /v2/stats)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;
const EN_PASS = 'en-Passwort-1';

/** @param {number | boolean} width @param {boolean | number} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: phone ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function throttle(_t, a) {
  const { b, until } = a;
  for (const [width, phone] of [
    [1280, false],
    [390, true],
  ]) {
    await size(b, width, phone);
    await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
    await b.evaluate(`(() => { window.__echt = window.fetch;
      window.fetch = (u, o) => /\\/api\\/v2\\/sets\\?/.test(String(u))
        ? Promise.resolve(new Response(JSON.stringify({ success: false, code: 'too_many_requests', error: 'Zu viele Anfragen' }),
            { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '200' } }))
        : window.__echt(u, o); return true; })()`);
    try {
      await b.evaluate(`document.getElementById('gsort').dispatchEvent(new Event('change')); true`);
      await until(`/Zu viele Anfragen/.test(document.getElementById('toasts').textContent)`, 'Hinweis 429');
    } finally {
      await b.evaluate(`window.fetch = window.__echt; true`);
    }
    const t =
      await b.evaluate(`(() => { const t = [...document.querySelectorAll('#toasts .toast')].find(x => /Zu viele/.test(x.textContent));
      const r = t.getBoundingClientRect(), z = t.querySelector('.toast-close').getBoundingClientRect();
      return { text: t.querySelector('.toast-text').textContent, upper: z.top - r.top, right: r.right - z.right }; })()`);
    assert.match(t.text, /^Zu viele Anfragen – in 4 Min\. wieder möglich\./);
    assert.ok(t.upper < 12 && t.right < 12, `✕ not at the top right (${width} px): ${JSON.stringify(t)}`);
    await b.evaluate(`document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); true`);
  }
  await size(b, 1280, false);
  // A switch to the collection asks list and metrics once each; the catalog the years only the first time.
  await go(a, '#/katalog', `!!document.querySelector('#catalog-grid .sc')`, 'Katalog');
  await go(a, '#/teile', `!!document.querySelector('#tab-parts .part-card')`, 'Teile');
  const prior = b.eventList.length;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await go(a, '#/katalog', `!!document.querySelector('#catalog-grid .sc')`, 'Katalog');
  const paths = b.eventList
    .slice(prior)
    .filter(
      (/** @type {import('../helpers/app-browser').CdpEvent} */ e) =>
        e.method === 'Network.requestWillBeSent' && /\/api\/v2\//.test(e.params.request.url),
    )
    .map((/** @type {import('../helpers/app-browser').CdpEvent} */ e) =>
      e.params.request.url.replace(/^.*\/api/, '').replace(/\?.*/, ''),
    );
  /** @param {string} p */
  const num = p => paths.filter((/** @type {string} */ x) => x === p).length;
  assert.deepEqual(
    [num('/v2/sets'), num('/v2/stats'), num('/v2/catalog/year-distribution')],
    [1, 1, 0],
    paths.join(' '),
  );
}

test('throttle', {
  concurrency: 1,
  timeout: 600_000,
}, async t => {
  const name = `r23_${process.pid}`;
  const a = await startApp(t, {
    name,
    holding: async (db, uid) => {
      await require('../helpers/inventory').bricklinkAccess();
      await patternHousehold(db, uid);
      // Two open runs of one kind, one after errors: label and long hint on the phone.
      await db.run(`INSERT INTO jobs (type, due_at, attempts, max_attempts, error_message)
        VALUES ('exchange_rates', NOW() + interval '5 hours', 4, 6, 'getaddrinfo ENOTFOUND www.ecb.europa.eu https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip')`);
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('exchange_rates', NOW() + interval '6 hours')`);
      const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
      const en = await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
         VALUES ($1, $2, $3, true, true, false) RETURNING id`,
        [`${name}_en`, `${name}_en@example.org`, await bcrypt.hash(EN_PASS, 4)],
      );
      await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'en')`, [en.id]);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'exchange_rates' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, name: string) => Promise<void>][]} */
  const checks = [['throttle', throttle]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
