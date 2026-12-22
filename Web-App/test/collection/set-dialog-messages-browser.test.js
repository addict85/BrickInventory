/**
 * The set dialog in the real browser: an unknown set is explained in plain words instead of „Fehler“, and the more
 * actions overlay the content instead of standing in the footer.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  in openModal again only toast('Fehler') → red: “unknown set”
 *   B  in the set dialog the classes v-more open-up removed → red: “more
 *      actions overlay the content” (the list stands in the footer)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('set dialog', { timeout: 280_000 }, async t => {
  const app = await startApp(t, { name: `r11_${process.pid}`, holding: patternCollection, allDesigns: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };

  await t.test('unknown set: plain text instead of "error"', async () => {
    await geh('sammlung');
    await b.evaluate(`location.hash = '#/sammlung/set/99999-9'; true`);
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(x => /nicht in deiner Sammlung/.test(x.textContent))`,
      'unbekanntes Set',
      100,
    );
    assert.equal(
      await b.evaluate(`!!document.querySelector('#toasts .toast .toast-action')`),
      true,
      'with „Hinzufügen“',
    );
  });

  await t.test('more actions overlay the content', async () => {
    await geh('sammlung');
    await b.evaluate(`location.hash = '#/sammlung/set/10294-1'; true`);
    await until(
      `document.getElementById('set-modal').classList.contains('open') && !!document.getElementById('m-det').querySelector('.dr')`,
      'Set-Dialog',
      100,
    );
    const height = `document.querySelector('#set-modal .mfooter').getBoundingClientRect().height`;
    const prior = await b.evaluate(height);
    await b.evaluate(`document.querySelector('#set-modal .more-menu > summary').click(); true`);
    await until(`document.querySelector('#set-modal .more-menu').open`, 'Menü offen');
    const situation =
      await b.evaluate(`({ list: document.querySelector('#set-modal .more-list').getBoundingClientRect().bottom,
      fuss: document.querySelector('#set-modal .more-menu > summary').getBoundingClientRect().top })`);
    assert.ok(
      situation.list <= situation.fuss + 1,
      `More actions overlay the content (above their button): ${JSON.stringify(situation)}`,
    );
    assert.ok(Math.abs((await b.evaluate(height)) - prior) < 2, 'the footer does not grow');
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
  });
});
