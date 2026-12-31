/**
 * The request budget (src/http/apiThrottle.ts) in a real browsing session: an administrator with a
 * household, 400 sets, a 20 000-set catalog, a priced wanted list and price alerts clicks through
 * gallery, set details, catalog (typing, scrolling, year jumps, details), wanted details, finances,
 * parts, minifigures and the “more” pages. Every /api/v2 response carries RateLimit-Remaining; the
 * session must use at most a fifth of the budget. A loop of catalog pages and of catalog details
 * (a route with an image download) still ends in 429, and the catalog then waits.
 *
 * Counter-checks (measured 05.12.2026, each alone):
 *   A  apiThrottle: every `GET /api/v2/catalog…` back at COST.fetch → red: “catalog list, search and
 *      year jumps cost one unit per request”, “a loop of catalog pages …”
 *   B  wanted-detail.js: /prices again on every opening → red: “a wanted detail with a cached price
 *      does not ask BrickLink”
 *   F  the price routes back at a weight of 20 → red: “a price query costs one unit”
 *   E  the state before (catalog 5, prices 20, BUDGET 600, /prices on every opening) → red as A, B
 *      and F, plus “the session uses at most a fifth of the budget” (337 units instead of 141)
 *   C  catalog.js: the `pausedUntil` check in loadPage removed → red: “after a 429 the catalog waits”
 *   D  apiThrottle lets every request through (the 429 branch never taken) → red: both loops “… end
 *      in 429” and “after a 429 the catalog waits”
 *   G  (12.12.2026) 30 requests and one more whose response the browser holds back (Fetch.requestPaused at
 *      the response stage) until after the budget reset, then the check `sentAfterReset` removed → red:
 *      “catalog list, search and year jumps …” (2 instead of 27): the held response carries the old
 *      window's remaining and undercuts every later step, as in CI on 9b58647a (“set detail -1”, 24 instead
 *      of 25); with the check green (measured 12.12.2026)
 *   H  (17.12.2026) the catalog rows as capture rows (source 'api') → red: “catalog list, search and year
 *      jumps …” ('the jumps load pages') and “after a 429 …” ('the first jump asks'): the catalog shows
 *      only the 400 held sets, so the jumps find their pages already loaded
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const WANTED = 20;

// The catalog comes from the CSV sync: capture rows ('api') would only show the 400 held sets.
/** @param {import('../helpers/db').TestDb} db @param {number} uid */
async function collection(db, uid) {
  await patternHousehold(db, uid);
  await db.run(`INSERT INTO rb_themes (id, name) VALUES (958001, 'Budget City') ON CONFLICT DO NOTHING`);
  await db.run(`INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts, source)
    SELECT 'b' || g || '-1', 'Budgetset ' || g, 1990 + g % 35, 958001, 100 + g, 'csv'
      FROM generate_series(1, 20000) g ON CONFLICT DO NOTHING`);
  await db.run(`INSERT INTO sets (user_id, set_number) SELECT $1, 'b' || g || '-1' FROM generate_series(1, 400) g`, [
    uid,
  ]);
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
     SELECT $1, 'b' || g || '-1', 1, 20 + g % 80, 'N', NOW() - (g || ' days')::interval FROM generate_series(1, 400) g`,
    [uid],
  );
  // Wanted items as the price run leaves them: with a cached market price in their condition.
  await db.run(
    `INSERT INTO wanted (user_id, set_number, condition)
     SELECT $1, 'b' || g || '-1', 'N' FROM generate_series(15001, 15000 + ${WANTED}) g`,
    [uid],
  );
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
     SELECT 'b' || g || '-1', 'N', 'EUR', 40, 50, 60, 50, 5, NOW() FROM generate_series(15001, 15000 + ${WANTED}) g
     ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
     SELECT $1, 'b' || g || '-1', 'N', 'below', 45, 'EUR' FROM generate_series(15001, 15010) g`,
    [uid],
  );
}

test('the request budget in a browsing session', { timeout: 420_000 }, async t => {
  const app = await startApp(t, { name: `budget_${process.pid}`, holding: collection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, settle, until, db, uid } = app;
  const { BUDGET, COST } = require('../helpers/sources').buildAndRequire()('src/http/apiThrottle.js');
  /** @type {{ step: string, url: string, status: number, remaining: number }[]} */
  const log = [];
  let step = '';
  // Requests count only once sent after the budget reset: one sent before it may be charged to the old
  // window and answer after the reset, with a remaining value that undercuts every later step.
  const sentAfterReset = new Set();
  let reset = false;
  b.listener.push(d => {
    if (d.method === 'Network.requestWillBeSent' && reset) sentAfterReset.add(d.params.requestId);
    if (d.method !== 'Network.responseReceived' || !d.params.response.url.includes('/api/v2/')) return;
    if (!sentAfterReset.has(d.params.requestId)) return;
    const h = Object.fromEntries(Object.entries(d.params.response.headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (h['ratelimit-remaining'] === undefined) return;
    log.push({
      step,
      url: d.params.response.url.replace(/^https?:\/\/[^/]+\/api\/v2/, ''),
      status: d.params.response.status,
      remaining: Number(h['ratelimit-remaining']),
    });
  });
  /** @param {string} s */
  const ev = s => b.evaluate(`(() => { ${s}; return true; })()`);
  /** @param {string} sel */
  const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
  /** @param {string} name */
  const tab = name => click(`.ntab[data-tab="${name}"]`);
  /** Units of a step: the lowest remaining before it minus the lowest after it.
   * @param {string} name
   */
  const used = name => {
    const before = Math.min(
      BUDGET,
      ...log.filter(e => log.indexOf(e) < log.findIndex(x => x.step === name)).map(e => e.remaining),
    );
    return before - Math.min(...log.filter(e => e.step === name).map(e => e.remaining));
  };
  /** @param {string} name @param {() => Promise<unknown>} fn */
  const at = async (name, fn) => {
    step = name;
    await fn();
    await settle();
    await sleep(200);
  };

  await settle();
  await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
  reset = true;
  await at('gallery', async () => {
    for (let i = 0; i < 4; i++) await ev('window.scrollBy(0, 1500)');
  });
  for (const i of [0, 3])
    await at('set detail', async () => {
      const card = `document.querySelectorAll('#gallery .sc[data-click="openModal"]')[${i}]`;
      await ev('window.scrollTo(0, 0)');
      await until(`!!${card}`, `gallery card ${i}`);
      await ev(`${card}.click()`);
      await sleep(800);
      await click('#set-modal [data-dialog-close]');
    });
  await at('catalog', async () => {
    await tab('catalog');
    await until(`!!document.querySelector('#catalog-grid .cat-page-ph')`, 'catalog placeholders');
    for (const ch of 'Budgetset 1') {
      await ev(`const s = document.getElementById('cat-search'); s.value += ${JSON.stringify(ch)};
        s.dispatchEvent(new Event('input'))`);
      await sleep(120);
    }
    await sleep(800);
    await settle();
    for (let i = 0; i < 6; i++) {
      await ev('window.scrollBy(0, 2000)');
      await sleep(350);
    }
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9, 0.2, 0.6, 0.95, 0.4, 0.05]) {
      await ev(`window.scrollTo(0, ${f} * (document.documentElement.scrollHeight - innerHeight))`);
      await sleep(500);
    }
  });
  for (const i of [0, 1, 2])
    await at('catalog detail', async () => {
      const card = `document.querySelectorAll('#catalog-grid [data-click="openCatModal"]')[${i}]`;
      await ev('window.scrollTo(0, 0)');
      await until(`!!${card}`, `catalog card ${i}`);
      await ev(`${card}.click()`);
      await until(`document.getElementById('cat-modal').classList.contains('open')`, 'catalog detail');
      await sleep(500);
      await click('#cat-modal [data-dialog-close]');
    });
  await at('wanted', () => tab('wanted'));
  for (let i = 0; i < 5; i++)
    await at('wanted detail', async () => {
      await ev(`document.querySelectorAll('#tab-wanted [data-click="openWantedDetail"]')[${i}].click()`);
      await sleep(800);
      await click('#mk-detail-modal [data-dialog-close]');
    });
  for (const name of ['finance', 'parts', 'minifigs']) await at(name, () => tab(name));
  for (const view of ['vouchers', 'alerts', 'locations', 'trash'])
    await at('more', async () => {
      await tab('more');
      // The page "Mehr" comes with its first opening (views on demand).
      await until(`!!document.querySelector('#tab-more .more-item[data-more-id="${view}"]')`, `more: ${view}`);
      await click(`#tab-more .more-item[data-more-id="${view}"]`);
      await sleep(600);
    });
  // The profile also sits in the menu under the user name; the household only on "Mehr".
  for (const view of ['household', 'profile'])
    await at('more', async () => {
      await click(view === 'profile' ? '#umenu-pop [data-more-id="profile"]' : '#tab-more [data-more-id="household"]');
      await sleep(600);
    });
  // The catalog last: the 429 case below scrolls in it.
  for (const name of ['gallery', 'finance', 'catalog']) await at('again', () => tab(name));

  const total = BUDGET - Math.min(...log.map(e => e.remaining));
  const report = [...new Set(log.map(e => e.step))].map(s => `${s} ${used(s)}`).join(', ');
  t.diagnostic(`session: ${log.length} requests, ${total} units (${report})`);

  await t.test('no request of the session is refused', () => {
    assert.deepEqual(
      log.filter(e => e.status === 429).map(e => e.url),
      [],
    );
  });

  await t.test('catalog list, search and year jumps cost one unit per request', () => {
    const catalog = log.filter(e => e.step === 'catalog');
    assert.ok(catalog.filter(e => e.url.startsWith('/catalog/sets?')).length >= 10, 'the jumps load pages');
    assert.equal(used('catalog'), catalog.length);
  });

  await t.test('a wanted detail with a cached price does not ask BrickLink', () => {
    const details = log.filter(e => e.step === 'wanted detail');
    assert.ok(
      details.some(e => e.url.endsWith('/price-history?conditions=all')),
      'the details were opened',
    );
    assert.deepEqual(
      details.filter(e => e.url.includes('/prices')).map(e => e.url),
      [],
    );
  });

  await t.test('the session uses at most a fifth of the budget', () => {
    assert.ok(total <= BUDGET / 5, `${total} units of ${BUDGET}: ${report}`);
  });

  /** Requests from the page itself, as fast as it can (well above 20/s); status and remaining of each.
   * @param {string} path
   * @param {number} n
   */
  /** @param {string} path @param {number} n @returns {Promise<[number, number][]>} */
  const burst = (path, n) =>
    b.evaluate(`(async () => { const out = [];
      for (let i = 0; i < ${n}; i++) {
        const r = await fetch(${JSON.stringify(path)}.replace('{i}', i + 1), { cache: 'no-store' });
        out.push([r.status, Number(r.headers.get('RateLimit-Remaining'))]);
      }
      return out; })()`);

  await t.test('a price query costs one unit; BrickLink has its own daily quota', async () => {
    await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
    const st = await burst('/api/v2/wanted/b15001-1/prices', 10);
    assert.deepEqual(
      st.map(([s]) => s),
      Array(10).fill(200),
    );
    // The page's status poll may draw one unit meanwhile.
    assert.ok(st[0][1] - st[9][1] <= 10, `remaining ${st[0][1]} → ${st[9][1]}`);
  });

  await t.test('a loop of catalog details ends in 429 at BUDGET / COST.fetch', async () => {
    await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
    const n = BUDGET / COST.fetch;
    const first = (await burst('/api/v2/catalog/sets/b15001-1', n + 1)).findIndex(([s]) => s === 429);
    assert.ok(first > n - 5 && first <= n, `first 429 at ${first}`);
  });

  await t.test('a loop of catalog pages ends in 429 at the budget', async () => {
    await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
    const st = (await burst('/api/v2/catalog/sets?page_size=1&page={i}', BUDGET + 1)).map(([s]) => s);
    // The page's status poll draws on the same budget meanwhile, so the 429 may come a few requests early.
    const first = st.indexOf(429);
    assert.ok(first > BUDGET - 20 && first <= BUDGET, `first 429 at ${first}`);
    assert.ok(st.slice(0, first).every(s => s === 200));
  });

  await t.test('after a 429 the catalog says so and waits instead of asking again', async () => {
    const jumps = [0.15, 0.45, 0.75, 0.35, 0.85];
    for (const [i, f] of jumps.entries()) {
      step = `limited ${i}`;
      await ev(`window.scrollTo(0, ${f} * (document.documentElement.scrollHeight - innerHeight))`);
      await sleep(500);
      await settle();
    }
    // The first jump may ask for the two pages in view at once; after their 429 nothing more is asked.
    const pages = jumps.map(
      (_, i) => log.filter(e => e.step === `limited ${i}` && e.url.startsWith('/catalog/sets?')).length,
    );
    assert.ok(pages[0] >= 1, 'the first jump asks');
    assert.deepEqual(pages.slice(1), [0, 0, 0, 0]);
    assert.ok(log.filter(e => e.step.startsWith('limited')).every(e => e.status === 429));
    const message = await b.evaluate(`document.getElementById('toasts').innerText`);
    assert.match(message, /Zu viele Anfragen/);
  });
});
