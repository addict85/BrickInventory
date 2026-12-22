/**
 * The background jobs in real Chrome, in the household (patternHousehold): no query while the tab is hidden, and each run names its role.
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  monitor.js schedules the next query without ifVisible() → red: “background jobs” (query in the
 *      hidden tab)
 *   B  monitor.js without a role on the job name → red: “background jobs”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function backgroundJobs(_t, a) {
  const { b, until, settle, db } = a;
  await db.run(`DELETE FROM jobs WHERE type = 'exchange_rates'`);
  await db.run(
    `INSERT INTO jobs (type, dedupe_key, due_at) VALUES ('exchange_rates', 'plan:exchange_rates', NOW() + interval '5 hours')`,
  );
  await db.run(`INSERT INTO jobs (type, attempts, max_attempts, error_message, due_at)
                VALUES ('exchange_rates', 3, 6, 'ECONNRESET', NOW() + interval '1 hour')`);
  /** @type {number[]} */
  const fetches = [];
  /** @param {{ method: string; params: { request: { url: string; }; }; }} d */
  const counter = d => {
    if (d.method === 'Network.requestWillBeSent' && d.params.request.url.includes('/api/v2/admin/jobs'))
      fetches.push(Date.now());
  };
  b.listener.push(counter);
  try {
    await b.evaluate(`document.getElementById('ntab-monitor').click(); true`);
    await until(`/Wechselkurse/.test(document.getElementById('tab-monitor').textContent)`, 'Aufträge');
    await b.evaluate(`document.querySelector('.mon-single')?.setAttribute('open', ''); true`);
    const lines = await b.evaluate(`[...document.querySelectorAll('#tab-monitor .mon-single tbody tr')]
      .filter(r => r.textContent.includes('Wechselkurse')).map(r => r.querySelector('.mon-role')?.textContent || '')`);
    assert.deepEqual(lines.sort(), ['Wiederholung nach Fehler', 'regulärer Lauf'], 'roles of the two runs');
    await settle();
    // Hidden: no query, even beyond the 15 s of the calm beat.
    await b.evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange')); true`);
    const ab = Date.now();
    for (const end = ab + 17_000; Date.now() < end; ) await sleep(250);
    assert.deepEqual(
      fetches.filter(row => row > ab),
      [],
      'polling in the hidden tab',
    );
    await b.evaluate(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true`);
    await until(`true`, 'visible');
    for (const end = Date.now() + 3000; !fetches.some(row => row > ab) && Date.now() < end; ) await sleep(100);
    assert.ok(
      fetches.some(row => row > ab),
      'visible again: no polling',
    );
  } finally {
    b.listener.splice(b.listener.indexOf(counter), 1);
    await b.evaluate(`delete document.hidden; true`);
    await switchTab(b, 'gallery');
  }
}

test('background jobs', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['background jobs', backgroundJobs]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
