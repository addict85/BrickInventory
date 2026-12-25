/**
 * The times of the background jobs name the day when it is not today („morgen 10:03“), in real Chrome, in the household (patternHousehold, sub-account with a long name).
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  monitor.js again fmtDate(…, 'zeit') → red: “times with a day” (“10:03” instead of “morgen 10:03”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function momentsWithTag(_t, a) {
  const { b, until, db } = a;
  const morgen = new Date();
  morgen.setDate(morgen.getDate() + 1);
  morgen.setHours(10, 3, 0, 0);
  const subsequent = new Date(morgen);
  subsequent.setDate(subsequent.getDate() + 2);
  for (const wann of [morgen, subsequent])
    await db.run(`INSERT INTO jobs (type, due_at) VALUES ('account_files', $1)`, [wann.toISOString()]);
  await b.evaluate(`document.getElementById('ntab-monitor').click(); true`);
  await until(`/Dateien gelöschter Konten/.test(document.getElementById('tab-monitor').textContent)`, 'Jobs');
  await b.evaluate(`document.querySelector('.mon-single')?.setAttribute('open', ''); true`);
  const row =
    await b.evaluate(`(() => { const lines = [...document.querySelectorAll('#tab-monitor tr')].filter(r => r.textContent.includes('Dateien gelöschter Konten'));
    return lines.map(r => r.innerText.replace(/\\s+/g, ' ')); })()`);
  const tag = `${String(subsequent.getDate()).padStart(2, '0')}.${String(subsequent.getMonth() + 1).padStart(2, '0')}.${subsequent.getFullYear()}`;
  const all = row.join(' | ');
  assert.ok(
    row.some((/** @type {string} */ s) => /entfernen \d+ 0 0 morgen 10:03/.test(s)),
    `Arten-Tabelle: ${all}`,
  );
  assert.ok(
    row.some((/** @type {string} */ s) => /offen \D*morgen 10:03/.test(s)),
    `Einzelauftrag morgen: ${all}`,
  );
  assert.ok(
    row.some((/** @type {string} */ s) => s.includes(`${tag}, 10:03`)),
    `Single job in three days with a date: ${all}`,
  );
}

test('times with a day', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r20_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['times with a day', momentsWithTag]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
