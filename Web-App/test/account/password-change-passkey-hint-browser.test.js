/**
 * Changing the password offers to remove all passkeys with a short label and the long explanation as its
 * description, in real Chrome, in the household (patternHousehold, sub-account with a long name).
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  #pw-pk again with the long text in the label, without aria-describedby → red: “password change”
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
async function passwordChange(_t, a) {
  const { b, until } = a;
  // The form is in the profile, which comes with its part.
  await b.evaluate(`document.querySelector('#umenu-pop [data-arg="profile"]').click(); true`);
  await until(`!!document.getElementById('pw-pk')`, 'Profil');
  const p = await b.evaluate(`(() => { const k = document.getElementById('pw-pk');
    const ids = (k.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean);
    return { label: k.closest('label').textContent.replace(/\\s+/g, ' ').trim(),
      description: ids.map(id => document.getElementById(id)?.textContent.trim() || '').join(' ') }; })()`);
  assert.equal(p.label, 'Auch alle Passkeys entfernen');
  assert.match(p.description, /^Empfohlen: Ein Passkey, den jemand Fremdes angelegt hat/);
}

test('password change', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r20_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['password change', passwordChange]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
