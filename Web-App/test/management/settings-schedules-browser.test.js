/**
 * Schedules and cache lifetime are set in one place, the settings, as fields that confirm their save,
 * in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  in monitor.js the schedule fields back into the services table → red:
 *      “settings in one place” (fields under background jobs)
 *   B  loadSchedules() not called when opening the settings → red:
 *      same place („Zeitpläne als Felder“)
 *   C  reportAtField() removed in saveCacheTtl → red: same place
 *      („Gespeichert ✓“ at the field)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function settingsOneLocation(_t, a) {
  const { b, until } = a;
  await b.evaluate(`document.getElementById('ntab-monitor').click(); true`);
  await until(`document.querySelectorAll('#monitor-content .mon-plan').length > 0`, 'Dienste');
  const fields = await b.evaluate(
    `[...document.querySelectorAll('#tab-monitor :is(select, input, textarea)')].filter(e => e.checkVisibility()).map(e => e.id || e.className)`,
  );
  assert.deepEqual(fields, [], 'background jobs still contains settings');
  await b.evaluate(`document.querySelector('#monitor-content .mon-plan ~ a').click(); true`);
  await until(
    `document.getElementById('tab-settings').classList.contains('active') && document.getElementById('settings-background').classList.contains('settings-active')`,
    'Einstellungen › Hintergrundarbeiten',
  );
  await until(`document.querySelectorAll('#settings-schedules .job-sched-input').length > 0`, 'Zeitpläne als Felder');
  await b.evaluate(`(() => { const s = document.getElementById('mon-cache-ttl'); s.value = '168';
    s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(`${text('#mon-cache-ttl + .field-status')} === 'Gespeichert ✓'`, '„Gespeichert ✓“ am Feld');
  const ttl = await b.evaluate(`fetch('/api/v2/admin/cache-ttl').then(r => r.json()).then(d => d.ttl)`);
  assert.equal(String(ttl), '168');
  await b.evaluate(`(() => { const f = document.querySelector('#settings-schedules .mon-minutes, #settings-schedules .mon-time');
    f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(`${text('#settings-schedules .field-status')} === 'Gespeichert ✓'`, 'Zeitplan bestätigt am Feld');
}

test('settings in one place', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r19_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['settings in one place', settingsOneLocation]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
