/**
 * Without a connection writing buttons are locked and name the banner as
 * the reason, instead of showing an error message after the click. When the
 * connection comes back, they are free again. On the real bundle in jsdom.
 *
 * Counter-checks (measured 02.11.2026, each on its own, bundle rebuilt):
 *   A  lockWrites(true) removed in showConnection → red: “offline:
 *      adding locked”
 *   B  MutationObserver not started → red: “redrawn buttons too”
 *   C  lockWrites(false) removed on coming back → red: “online: free again”
 *   D  (02.11.) old single list instead of schreibt() (only bp/bd and five
 *      name patterns, #rb-hint excepted) → red: “all writing
 *      controls” (import, enter key, file choice, edit)
 *   E  (08.11.) old rule back (bp/bd always, otherwise name regex) → red:
 *      “all writing controls” (enter key locked)
 *   F  band without its "Why?" (views/index.html as before) → red: “offline: adding locked”
 *   H  (02.01.2027) 'data-blur' left out of SERVED → red: “all writing controls …” (quantity and price of a purchase)
 *   G  needsServer() back to writes() → red: “search and filters the server answers …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, tick } = require('../helpers/ui');

test('offline: writing buttons locked', async t => {
  const { w, d } = await openUi();
  try {
    const add = d.querySelector('#tab-gallery button[data-click="openCapture"]');
    const filter = d.querySelector('#tab-gallery .filter-button');
    assert.ok(add && filter);
    Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => false });
    w.dispatchEvent(new w.Event('offline'));
    await tick(10);
    await t.test('offline: adding locked', () => {
      assert.equal(d.getElementById('offline-band').hidden, false);
      assert.equal(add.disabled, true);
      assert.match(add.getAttribute('aria-describedby') || '', /offline-band/);
      assert.equal(filter.disabled, false, 'reading stays possible');
      assert.match(d.getElementById('offline-band').textContent, /^Offline – .*gesperrt/);
      assert.match(d.querySelector('#offline-band details').textContent, /Wieso\?.*Android-App kann offline/s);
    });
    await t.test('all writing controls, reading stays free', async () => {
      const import_ = d.querySelector('#tab-gallery .import-menu > summary');
      assert.equal(import_.getAttribute('aria-disabled'), 'true', 'Importieren');
      import_.click();
      assert.equal(import_.parentElement.open, false, 'import opens anyway');
      assert.equal(
        d.querySelector('#rb-hint .btn.btn-primary').disabled,
        false,
        'entering the key only leads to the settings',
      );
      assert.equal(d.querySelector('#rb-hint .hint-close').disabled, false, 'close the hint');
      const files = [...d.querySelectorAll('input[type=file]')];
      assert.ok(files.length >= 3 && files.every(f => f.disabled), 'Datei-Wahl');
      const div = d.createElement('div');
      div.innerHTML =
        '<button class="v-btn" data-click="editVoucher">B</button><button class="v-btn" data-click="copyVoucher">K</button>';
      d.body.appendChild(div);
      await tick(10);
      assert.deepEqual(
        [...div.querySelectorAll('button')].map(k => k.disabled),
        [true, false],
      );
      // Quantity and price of a purchase save on leaving the field: typed offline they would look saved.
      div.innerHTML =
        '<input data-blur="acqSave" /><input data-blur="manAcqSave" /><input data-blur="locationTyped" />';
      await tick(10);
      assert.deepEqual(
        [...div.querySelectorAll('input')].map(k => k.disabled),
        [true, true, false],
      );
      for (const sel of ['.ntab[data-tab="finance"]', '#btn-umenu', '.umenu-item[data-arg="profile"]']) {
        // The tabs are links: they have no `disabled`, so a lock would show as aria-disabled.
        const el = d.querySelector(sel);
        assert.notEqual(el.disabled, true, sel);
        assert.notEqual(el.getAttribute('aria-disabled'), 'true', sel);
      }
    });
    await t.test('search and filters the server answers are locked, the finance search is not', () => {
      const locked = (/** @type {string} */ id) => d.getElementById(id).disabled;
      for (const id of [
        'gs',
        'gtheme',
        'gsort',
        'parts-search',
        'parts-color',
        'fig-search',
        'mks',
        'mksort',
        'cat-search',
      ])
        assert.equal(locked(id), true, id);
      assert.match(d.getElementById('gs').getAttribute('aria-describedby') || '', /offline-band/);
      assert.equal(locked('fin-search'), false, 'the finance tables search in the page');
      assert.match(d.querySelector('#offline-band details').textContent, /Suchen, Filtern und Sortieren .* Server/);
    });
    await t.test('redrawn buttons too', async () => {
      const div = d.createElement('div');
      div.innerHTML = '<button class="btn btn-primary" data-click="saveAlert">Speichern</button>';
      d.body.appendChild(div);
      await tick(10);
      assert.equal(div.querySelector('button').disabled, true);
    });
    await t.test('online: free again', async () => {
      Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => true });
      w.dispatchEvent(new w.Event('online'));
      await tick(10);
      assert.equal(add.disabled, false);
      assert.equal(d.getElementById('gs').disabled, false);
      assert.equal(add.hasAttribute('aria-describedby'), false);
      assert.equal(d.querySelector('#tab-gallery .import-menu > summary').hasAttribute('aria-disabled'), false);
      assert.equal(d.getElementById('offline-band').hidden, true);
    });
  } finally {
    w.close();
  }
});
