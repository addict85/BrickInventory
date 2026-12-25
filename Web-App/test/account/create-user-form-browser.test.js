/**
 * Creating a user reports every field error at once, and the fields line up on the desktop and take the
 * full width on the phone, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  btn-cu aborts again after the first field error → red: “create user” (only one message)
 *   B  styles.css without `.user-new{align-items:flex-start}` → red: same place (input fields offset)
 *   C  mobile.css without the full width for .user-new > .fg → red: same place (390 px)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: width <= 640,
  });
}
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function createUser(_t, a) {
  const { b, until } = a;
  await size(b, 1280);
  await switchTab(b, 'settings');
  // The settings page comes with its part.
  await until(`!!document.querySelector('.settings-link[data-arg="usermgmt"]')`, 'Einstellungen');
  await b.evaluate(`document.querySelector('.settings-link[data-arg="usermgmt"]').click(); true`);
  await until(`document.getElementById('btn-cu')?.checkVisibility()`, 'Benutzerverwaltung');
  /** @param {string} id @param {string} value */
  const put = (id, value) =>
    b.evaluate(`(() => { const f = document.getElementById('${id}'); f.value = ${JSON.stringify(value)};
      f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const state = `(() => { const r = id => document.getElementById(id).getBoundingClientRect();
    const view = id => !!document.getElementById(id)?.checkVisibility();
    const line = document.querySelector('.user-new').getBoundingClientRect();
    return { nameError: view('nu-n-error') ? ${text('#nu-n-error')} : '', pwError: view('nu-p-error') ? ${text('#nu-p-error')} : '',
      nameRule: view('nu-n-rule'), pwRule: view('nu-p-rule'),
      upper: [r('nu-n').top, r('nu-p').top].map(Math.round), hook: (r('nu-a').top + r('nu-a').bottom) / 2,
      field: [r('nu-n').top, r('nu-n').bottom], line: line.width,
      widths: ['nu-p', 'nu-a'].map(id => document.getElementById(id).closest('.fg').getBoundingClientRect().width) }; })()`;
  await put('nu-n', '');
  await put('nu-p', '');
  await b.evaluate(`document.getElementById('btn-cu').click(); true`);
  await until(`!!document.getElementById('nu-p-error')?.checkVisibility()`, 'Meldungen');
  let s = await b.evaluate(state);
  assert.equal(s.nameError, 'Bitte einen Benutzernamen eintragen.');
  assert.equal(s.pwError, 'Bitte ein Passwort eintragen.', 'only one message at a time');
  assert.deepEqual([s.nameRule, s.pwRule], [false, false], 'rule and message at the same time');
  assert.equal(await b.evaluate('document.activeElement.id'), 'nu-n', 'focus on the first error');
  // Only the name wrong: next to the message stands the password rule, the fields stay at one height.
  await put('nu-p', 'Ziegel-Turm-Fenster-42');
  await put('nu-n', 'a b');
  await b.evaluate(`document.getElementById('btn-cu').click(); true`);
  await until(`!!document.getElementById('nu-n-error')?.checkVisibility()`, 'Meldung am Namen');
  s = await b.evaluate(state);
  assert.equal(s.pwError, '');
  assert.equal(s.pwRule, true, 'password rule is missing');
  assert.equal(s.upper[0], s.upper[1], `Eingabefelder versetzt: ${s.upper}`);
  assert.ok(s.hook > s.field[0] && s.hook < s.field[1], `tick ${s.hook} next to field ${s.field}`);
  try {
    await size(b, 390, 844);
    await until(`innerWidth === 390`, 'Telefonbreite');
    s = await b.evaluate(state);
    for (const w of s.widths) assert.ok(w >= s.line - 1, `${w} px von ${s.line} px`);
  } finally {
    await put('nu-n', '');
    await put('nu-p', '');
    await size(b, 1280);
  }
}

test('create user', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['create user', createUser]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
