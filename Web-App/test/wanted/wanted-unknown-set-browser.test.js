/**
 * A wanted item whose set is not in the catalog asks the catalog nothing and keeps its own name, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  catalog query of the wishlist without `if (w.name)` → red: “wanted list: set not in the catalog”
 *      (request to /catalog/sets/10276-1)
 *   B  tileName(): parts without aria-hidden → red: “wanted list: set not in the catalog”
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** Name and description in the accessibility tree, as a screen reader gets them.
 * @param {string} sel
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function vorgelesen(b, sel) {
  const { root } = await b.tab('DOM.getDocument', { depth: 0 });
  const { nodeId } = await b.tab('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
  assert.ok(nodeId, `${sel} is missing`);
  const { nodes } = await b.tab('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
  return { name: nodes[0].name?.value || '', description: nodes[0].description?.value || '' };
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
async function wantedUnknown(_t, a) {
  const { b, until } = a;
  await go(a, '#/merkliste', `!!document.querySelector('#mk-list .mk-row')`, 'Merkliste');
  assert.equal((await vorgelesen(b, '#mk-list .mk-row')).name, '10276-1');
  assert.match(await b.evaluate(text('#mk-list .mk-row .mk-sub')), /^Set noch nicht im Katalog · Neuware$/);
  const prior = b.eventList.length;
  await b.evaluate(`document.querySelector('#mk-list .mk-row').click(); true`);
  await until(`document.getElementById('mk-detail-modal').classList.contains('open')`, 'Merkposten-Detail');
  await a.settle(5000);
  assert.match(await b.evaluate(text('#mk-m-det')), /Katalog ?Set noch nicht im Katalog — Name, Jahr und Thema/);
  assert.doesNotMatch(await b.evaluate(text('#mk-m-det')), /Jahr —/);
  const catalogRequests = b.eventList
    .slice(prior)
    .filter(
      (/** @type {import('../helpers/app-browser').CdpEvent} */ e) =>
        e.method === 'Network.requestWillBeSent' && /\/catalog\/sets\/10276-1/.test(e.params.request.url),
    );
  assert.equal(catalogRequests.length, 0, 'request to the catalogue that ends with 404');
  await b.evaluate(CLOSE);
}

test('wanted list', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [['wanted list: set not in the catalog', wantedUnknown]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
