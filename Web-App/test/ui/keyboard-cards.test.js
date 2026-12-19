/**
 * Cards and rows with data-click can be triggered by keyboard —
 * on the real bundle in jsdom (public/js/generic/actions.js).
 *
 * Counter-check (measured on 27.10.): the keydown listener in actions.js
 * removed → red: “Enter on a card".
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const jsdom = require(path.join(ROOT, 'node_modules', 'jsdom'));
const HTML = fs.readFileSync(path.join(ROOT, 'dist', 'public', 'index.html'), 'utf8');
const { BUNDLE_FILE, placeBundleSafe } = require('../helpers/bundle');
placeBundleSafe();
const BUNDLE = fs.readFileSync(BUNDLE_FILE, 'utf8');

async function win() {
  const dom = new jsdom.JSDOM(HTML, { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => ({ success: true }),
  });
  w.eval(BUNDLE);
  if (w.document.readyState === 'loading') await new Promise(r => w.document.addEventListener('DOMContentLoaded', r));
  return w;
}

/** @param {import('../helpers/ui').UiWindow} w */
function setup(w) {
  const d = w.document,
    target = d.createElement('div');
  target.innerHTML = `
    <div class="sc" id="karte" tabindex="0" role="button" data-click="stopEvent">
      <button id="innen" data-click="stopEvent">x</button></div>
    <table><tbody><tr id="zeile" tabindex="0" data-click="stopEvent"><td>1</td></tr></tbody></table>`;
  d.body.appendChild(target);
  const klicks = { card: 0, row: 0 };
  d.getElementById('karte').addEventListener('click', (/** @type {{ target: Element }} */ e) => {
    if (e.target.id === 'karte') klicks.card++;
  });
  d.getElementById('zeile').addEventListener('click', () => {
    klicks.row++;
  });
  return klicks;
}
/** @param {import('../helpers/ui').UiWindow} w @param {Element} el @param {string} key */
const taste = (w, el, key) =>
  el.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

test('cards and rows via keyboard', async t => {
  const w = await win();
  t.after(() => w.close());
  const d = w.document,
    k = setup(w);

  await t.test('Enter on a card', () => {
    taste(w, d.getElementById('karte'), 'Enter');
    assert.equal(k.card, 1);
  });
  await t.test('space bar on role="button"', () => {
    taste(w, d.getElementById('karte'), ' ');
    assert.equal(k.card, 2);
  });
  await t.test('table row: Enter yes, space bar no', () => {
    taste(w, d.getElementById('zeile'), 'Enter');
    taste(w, d.getElementById('zeile'), ' ');
    assert.equal(k.row, 1);
  });
  await t.test('a button in the card does not trigger the card', () => {
    taste(w, d.getElementById('innen'), 'Enter');
    assert.equal(k.card, 2);
  });
});
