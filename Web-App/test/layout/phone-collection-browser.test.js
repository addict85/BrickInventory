/**
 * On the phone in real Chrome, in the household with a storage location: the open filter button shows its state, disclosures carry a marker, the metrics
 * stand on one baseline, parts form two columns, and a heading that sticks out only a few pixels below
 * the header does not also put the title into the header.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  `.filter-button[aria-expanded="true"]` never applying → red: “phone”
 *   B  summary::before with content:none → red: “phone” (no disclosure marker)
 *   C  `.bstat::after { line-height: 1 }` removed → red: “phone” (214/214/212)
 *   D  parts grid again 6.75rem → red: “phone” (not two columns)
 *   E  rootMargin again fixed -64px → red: “phone” (title in the header while the heading sticks out
 *      6 px below it)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** @param {number | boolean} width @param {number} height @param {boolean | number} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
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
async function phone(_t, a) {
  const { b, until } = a;
  await size(b, 390, 844, true);
  try {
    await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
    const button = '#tab-gallery .filter-button';
    const closed = await b.evaluate(`getComputedStyle(document.querySelector('${button}')).backgroundColor`);
    await b.evaluate(`document.querySelector('${button}').click(); true`);
    await until(`document.querySelector('${button}').getAttribute('aria-expanded') === 'true'`, 'Filter offen');
    const open = await b.evaluate(`getComputedStyle(document.querySelector('${button}')).backgroundColor`);
    assert.notEqual(open, closed, 'filter button open looks like closed');
    await b.evaluate(`document.querySelector('${button}').click(); true`);

    // Number row on one baseline.
    const upper =
      await b.evaluate(`[...document.querySelectorAll('#tab-gallery .bstat')].filter(x => x.checkVisibility())
      .map(x => Math.round(x.querySelector('.bstat-v').getBoundingClientRect().bottom))`);
    assert.equal(new Set(upper).size, 1, `metrics staggered: ${upper}`);

    // Parts and figures in as many columns as the sets.
    await go(a, '#/teile', `!!document.querySelector('#tab-parts .part-card')`, 'Teile');
    const columns = await b.evaluate(`new Set([...document.querySelectorAll('#tab-parts .parts-list > .part-card')]
      .map(k => Math.round(k.getBoundingClientRect().left))).size`);
    assert.equal(columns, 2, 'parts not in two columns');

    // Background jobs: if the heading only sticks out a few pixels below the header, the
    // title does not additionally stand in the header.
    await go(a, '#/hintergrund', `!!document.querySelector('#tab-monitor .ptitle')?.checkVisibility()`, 'Hintergrund');
    await b.evaluate(`(() => { const head = document.querySelector('header').getBoundingClientRect().bottom;
      const h = document.querySelector('#tab-monitor .ptitle').getBoundingClientRect();
      window.scrollBy(0, h.bottom - head - 6); return true; })()`);
    await a.settle(1000);
    const twice = await b.evaluate(`(() => { const k = document.getElementById('header-view');
      const h = document.querySelector('#tab-monitor .ptitle').getBoundingClientRect();
      return { head: k.checkVisibility() && k.textContent, ueberstand: h.bottom - document.querySelector('header').getBoundingClientRect().bottom }; })()`);
    assert.ok(!(twice.head && twice.ueberstand > 0), `title twice: ${JSON.stringify(twice)}`);
    await until(`!!document.querySelector('#jobs-card .mon-single > summary')`, 'Einzelne Aufträge');
    const chars =
      await b.evaluate(`(() => { const v = getComputedStyle(document.querySelector('#jobs-card .mon-single > summary'), '::before');
      return { content: v.content, width: parseFloat(v.width) }; })()`);
    assert.ok(chars.content !== 'none' && chars.width > 3, `no expand marker (${JSON.stringify(chars)})`);
  } finally {
    await size(b, 1280, 900, false);
  }
}

test('phone', { concurrency: 1, timeout: 400_000 }, async t => {
  const name = `r22_${process.pid}`;
  const a = await startApp(t, {
    name,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal')`, [uid]);
      // A job, so that „Einzelne Aufträge“ appears as an expandable list.
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('account_files', NOW() + interval '5 hours')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'account_files' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, name: string) => Promise<void>][]} */
  const checks = [['phone', phone]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
