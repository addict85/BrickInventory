/**
 * Deleting a set in the household in real Chrome, in the household with a sub-account: the choice names the accounts and preselects the own copy, the
 * own copy is deleted at once with undo, and the focus moves to the next card.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  deletionChoice() without the household case → red: “deleting in the household” (accounts missing)
 *   B  focusLost() returns immediately → red: same place (focus not on the set)
 *   C  (16.11.2026) in deletionChoice() „aus allen Konten“ again as the first (preselected) option →
 *      red: “deleting in the household”
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;
const EN_PASS = 'en-Passwort-1';

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** @param {import('node:test').TestContext} _t @param {string} name
 * @param {import('../helpers/app-browser').App} a
 */
async function remove(_t, a, name) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="21318-1"]')`, 'Sammlung');
  /** @param {string} nr */
  const removeIt = async (nr, question = true) => {
    await b.evaluate(`(() => { const k = document.querySelector('#gallery .sc[data-arg="${nr}"]'); k.querySelector('.tile-open').focus();
      k.querySelector('.delbtn').click(); return true; })()`);
    if (question) await until(`document.getElementById('confirm-modal').classList.contains('open')`, 'Rückfrage');
    await a.settle(3000);
  };
  await removeIt('21318-1');
  const question = await b.evaluate(
    `({ text: ${text('#cd-msg')}, choice: [...document.querySelectorAll('#cd-choice label')].map(l => l.textContent.trim()),
      chosen: document.querySelector('#cd-choice input:checked')?.closest('label')?.textContent.trim() })`,
  );
  assert.match(
    question.text,
    new RegExp(`${name} \\(ich\\) ×1, ${name}_kind ×1`),
    'accounts and piece counts are missing',
  );
  assert.equal(question.choice.length, 3, `no choice: ${JSON.stringify(question)}`);
  assert.match(
    question.chosen || '',
    /\(ich\)/,
    `the preselected one is not the own copy: ${JSON.stringify(question)}`,
  );
  const prior = b.eventList.length;
  await b.evaluate(
    `[...document.querySelectorAll('#cd-choice label')].find(l => l.textContent.includes('_kind')).querySelector('input').click();
    document.getElementById('cd-confirm').click(); true`,
  );
  await until(`!document.querySelector('#gallery .sc[data-arg="21318-1"] .owner-badge')`, 'nur noch eigenes Exemplar');
  await a.settle();
  const target = b.eventList
    .slice(prior)
    .find(
      (/** @type {import('../helpers/app-browser').CdpEvent} */ e) =>
        e.method === 'Network.requestWillBeSent' && e.params.request.method === 'DELETE',
    )?.params.request.url;
  assert.match(target, /\/v2\/sets\/21318-1\?accounts=\d+$/, 'only the sub-account selected');
  const active = `(() => { const e = document.activeElement; return e.tagName + ' ' + (e.dataset.arg || e.textContent.trim().slice(0, 20)); })()`;
  assert.equal(await b.evaluate(active), 'BUTTON 21318-1', 'focus not on the remaining set');

  const rowList = await b.evaluate(`[...document.querySelectorAll('#gallery .sc')].map(k => k.dataset.arg)`);
  const nr = rowList[1];
  // Only the own copy: restorable, so no question (js/components/deletion.js), the toast offers undo.
  await removeIt(nr, false);
  await until(`!document.querySelector('#gallery .sc[data-arg="${nr}"]')`, 'Set gelöscht');
  assert.notEqual(
    await b.evaluate(`document.getElementById('confirm-modal').classList.contains('open')`),
    true,
    'confirmation prompt before the own set',
  );
  await a.settle();
  assert.equal(await b.evaluate(active), `BUTTON ${rowList[2]}`, 'focus after deleting not on the next card');
  await b.evaluate(
    `(() => { const k = [...document.querySelectorAll('#toasts .toast-action')].at(-1); k.focus(); k.click(); return true; })()`,
  );
  await until(`!!document.querySelector('#gallery .sc[data-arg="${nr}"]')`, 'zurückgeholt');
  await a.settle();
  await until(`document.activeElement?.dataset?.arg === '${nr}'`, 'Fokus auf der zurückgeholten Karte (Runde 24)');
}

test('deleting in the household', {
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
  const checks = [['deleting in the household', remove]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
