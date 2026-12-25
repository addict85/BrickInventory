/**
 * The offline band in real Chrome, in the household with a sub-account: at the very top, covering neither menu nor bar, and a control scrolled to the
 * top edge stays below band, header and bar.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  .offline-band again top:0;z-index:120 → red: “offline band” (menu covered)
 *   B  (11.12.2026) .offline-band again sticky at top:var(--band-top) below the bar → red: “offline band”
 *      (band at 102 px instead of 0 at 1280 × 900)
 *   C  (11.12.2026) measureBars() without the band in --bar-top (js/views/shell/mobile.js) → red: “offline
 *      band” (a control scrolled to the top edge lies behind band and bars: 110 against 139 px)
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
async function offlineBand(_t, a) {
  const { b, until } = a;
  await go(a, '#/finanzen', `!!document.querySelector('#fin-tbl tbody tr')`, 'Finanzen');
  await b.tab('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  try {
    await b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click(); true`);
    await until(`!document.getElementById('offline-band').hidden`, 'Offline-Band');
    // At 900 px the header stays; at 450 px (200 % zoom) it gives way when scrolling down.
    for (const height of [900, 450]) {
      await b.tab('Emulation.setDeviceMetricsOverride', { width: 1280, height, deviceScaleFactor: 1, mobile: false });
      await b.evaluate(`window.scrollTo(0, 0); window.scrollTo(0, 600); true`);
      await until('window.scrollY > 300', 'gerollt');
      await a.settle(400);
      const m = await b.evaluate(`(() => { const band = document.getElementById('offline-band').getBoundingClientRect();
        const box = s => document.querySelector(s).getBoundingClientRect();
        const k = box('#btn-umenu'), shown = k.bottom > band.bottom + 1;
        const upper = document.elementFromPoint(k.left + k.width / 2, k.top + k.height / 2);
        return { height: innerHeight, band: Math.round(band.top), bandBottom: Math.round(band.bottom), shown,
          menu: !shown || !!upper?.closest('#btn-umenu'), nav: Math.round(box('nav').top) }; })()`);
      assert.equal(m.band, 0, `band not at the top: ${JSON.stringify(m)}`);
      assert.ok(m.menu, `user menu covered: ${JSON.stringify(m)}`);
      assert.ok(m.nav >= m.bandBottom - 1, `bar under the band: ${JSON.stringify(m)}`);
      if (height === 900) assert.ok(m.shown, `header hidden at full height: ${JSON.stringify(m)}`);
    }
    // A control scrolled to the top edge (scrollIntoView, as the views do) stays below band, header and bar:
    // scroll-padding counts the band.
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const h = await b.evaluate(`(() => { const tab = document.querySelector('#tab-finance');
      const gap = () => Object.assign(document.createElement('div'), { className: 'probe-gap' });
      const probe = Object.assign(document.createElement('button'), { textContent: 'probe' });
      const [a, z] = [gap(), gap()]; a.style.height = z.style.height = '3000px';
      tab.append(a, probe, z); scrollTo(0, document.body.scrollHeight); probe.focus({ preventScroll: true });
      probe.scrollIntoView({ block: 'start' });
      const r = { probe: Math.round(probe.getBoundingClientRect().top), bars: Math.round(document.querySelector('nav').getBoundingClientRect().bottom) };
      a.remove(); probe.remove(); z.remove(); return r; })()`);
    assert.ok(h.probe >= h.bars, `focused control behind band and bars: ${JSON.stringify(h)}`);
  } finally {
    await b.tab('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await size(b, 1280, false);
    await b.evaluate(`window.scrollTo(0, 0); true`);
  }
  await until(`document.getElementById('offline-band').hidden`, 'wieder verbunden', 300).catch(() => {});
}

test('offline band', {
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
  const checks = [['offline band', offlineBand]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
