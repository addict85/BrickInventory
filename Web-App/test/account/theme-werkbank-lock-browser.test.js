/**
 * The theme „werkbank“ locks the choice of appearance, in the real browser.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  in showThemeChoice() the locking of the appearance removed → red:
 *      “werkbank locks the appearance”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('werkbank theme', { timeout: 280_000 }, async t => {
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

  await t.test('werkbank locks the appearance', async () => {
    await geh('konto');
    await until(`document.getElementById('design-choice')?.options.length > 1`, 'Design-Wahl');
    await b.evaluate(
      `(() => { const s = document.getElementById('design-choice'); s.value = 'werkbank'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
    await until(`document.getElementById('dark-choice').disabled`, 'Werkbank sperrt die Darstellung', 50);
    assert.equal(await b.evaluate(`document.getElementById('dark-hint').hidden`), false);
    await b.evaluate(
      `(() => { const s = document.getElementById('design-choice'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
    await until(`!document.getElementById('dark-choice').disabled`, 'andere Designs geben sie frei', 50);
  });
});
