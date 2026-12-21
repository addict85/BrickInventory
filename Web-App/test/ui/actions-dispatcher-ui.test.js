/**
 * The dispatcher (js/generic/actions.js) and image errors in jsdom on the bundle from
 * main.js, which additionally puts the registry on window: a click passes arguments,
 * field value and `this` through, an image error is retried once before the
 * fallback applies, and the log window loads its script as a file.
 *
 * Counter-checks (measured 08.11.2026, each alone, reset afterwards):
 *   B  in handle() the loop over data-arg… stopped after data-arg2
 *      (list without data-arg3) → red: “a click passes arguments …”
 *   C  `fn.apply(el, args)` → `fn(...args)` → red: “a click passes arguments, field value and this through”
 *   D  the `true` (capture) removed from the error listener → red: “an image error
 *      is retried once …” and “the zoom keeps …” (error does not bubble)
 *   E  the branch `if (!el.dataset.retried && el.src)` removed → red: “an
 *      image error is retried once …”
 *   F  the branch for data-onerror="keep" removed → red: “the zoom keeps …”
 *   G  in openLogViewer back to `'<script>' + …` instead of logviewer.js → red:
 *      “the log window loads its script as a file”
 *   H  `import './generic/actions.js';` deleted from main.js → red: all cases here
 *   I  dispatch() without partOfAction() (every unknown handler loads all parts) → red: “a handler a
 *      part names loads that part alone” (the admin part loaded too)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildTestBundle } = require('../helpers/bundle');

process.env.TEST_BUNDLE = buildTestBundle(
  'actions-dispatcher',
  "import { actionNames, registerActions } from './core/registry.js';\n" +
    "import { pendingPartOf } from './core/on-demand.js';\n" +
    'window.__registry = { actionNames, registerActions, pendingPartOf };\n',
);
const { openUi, viewMounted, switchTab, waitFor, tick } = require('../helpers/ui');

test('a click passes arguments, field value and this through', async () => {
  const { w, d } = await openUi();
  try {
    /** @type {{ dies: any; args: any[]; }[]} */
    const seen = [];
    w.__registry.registerActions({
      probeAction(/** @type {unknown[]} */ ...args) {
        seen.push({ dies: this, args });
      },
    });
    const host = d.createElement('div');
    host.innerHTML =
      '<button id="p1" data-click="probeAction" data-arg="1" data-arg2="b" data-arg3="c">x</button>' +
      '<input id="p2" data-click="probeAction" data-arg="k" data-val="1" value="42">' +
      '<button id="p3" data-click="gibtEsNicht">x</button>';
    d.body.append(host);
    d.getElementById('p1').click();
    d.getElementById('p2').click();
    /** @type {string[]} */
    const warnings = [];
    w.console.warn = (/** @type {unknown[]} */ ...a) => warnings.push(a.join(' '));
    d.getElementById('p3').click();
    assert.equal(seen.length, 2);
    assert.equal(seen[0].dies, d.getElementById('p1'), 'this is the triggering element');
    // data-arg always arrives as a string; the event comes last.
    assert.deepEqual(seen[0].args.slice(0, 3), ['1', 'b', 'c']);
    assert.equal(seen[0].args[3]?.type, 'click');
    assert.deepEqual(seen[1].args.slice(0, 2), ['k', '42'], 'data-val="1" passes the field value');
    // Only after the parts loaded on demand have had their chance to register it (on-demand.js).
    assert.ok(
      await waitFor(() => warnings.some(t => t.includes('unknown handler') && t.includes('gibtEsNicht'))),
      'A typo in the handler name must be noticed',
    );
  } finally {
    w.close();
  }
});

/** An image that does not load: error does not bubble, the dispatcher listens in the capture phase.
 * @param {import('../helpers/ui').UiWindow} w
 * @param {Element} img
 */
const failure = (w, img) => img.dispatchEvent(new w.Event('error'));

test('an image error is retried once before the fallback applies', async () => {
  const { w, d } = await openUi();
  try {
    const host = d.createElement('div');
    host.innerHTML = '<img id="b1" alt="" src="/images/sets/1-1.jpg" data-orig="/images/sets/1-1-gross.jpg">';
    d.body.append(host);
    const img = d.getElementById('b1');
    /** @type {unknown[]} */
    const isSet = [];
    const original = Object.getOwnPropertyDescriptor(w.HTMLImageElement.prototype, 'src');
    Object.defineProperty(img, 'src', {
      get() {
        return original.get.call(this);
      },
      set(v) {
        isSet.push(v);
        original.set.call(this, v);
      },
    });
    failure(w, img);
    assert.equal(img.dataset.retried, '1', 'No second attempt scheduled');
    assert.ok(img.getAttribute('src'), 'The image is already gone after the first error');
    // After one second the same address again, via a freshly set attribute.
    assert.ok(await waitFor(() => isSet.length > 0, 3000), 'The second attempt does not come');
    assert.equal(isSet[0], 'http://localhost/images/sets/1-1.jpg');
    // Only the second error resorts to the fallback: the full resolution from data-orig.
    failure(w, img);
    assert.equal(img.getAttribute('src'), '/images/sets/1-1-gross.jpg');
  } finally {
    w.close();
  }
});

test('the zoom keeps its address if the image does not load', async () => {
  const { w, d } = await openUi();
  try {
    const img = d.getElementById('lightbox-img');
    assert.equal(img.dataset.onerror, 'keep');
    img.dataset.retried = '1';
    img.setAttribute('src', '/images/sets/2-1.jpg');
    /** @type {string[]} */
    const warnings = [];
    w.console.warn = (/** @type {unknown[]} */ ...a) => warnings.push(a.join(' '));
    failure(w, img);
    failure(w, img);
    assert.equal(img.getAttribute('src'), '/images/sets/2-1.jpg', 'Otherwise the zoom shows an empty overlay');
    assert.equal(img.dataset.fallbackDone, undefined);
    assert.ok(
      warnings.some(t => t.includes('[img]') && t.includes('/images/sets/2-1.jpg')),
      'The console names the address',
    );
  } finally {
    w.close();
  }
});

test('the log window loads its script as a file', async () => {
  const { w, d } = await openUi();
  try {
    let written = '';
    w.open = () => ({
      document: {
        open() {},
        write(/** @type {string} */ s) {
          written += s;
        },
        close() {},
      },
    });
    // The button sits in the monitor, which comes with the admin part.
    await switchTab(w, 'monitor');
    await waitFor(() => d.querySelector('[data-click="openLogViewer"]'));
    d.querySelector('[data-click="openLogViewer"]').click();
    await tick(0);
    assert.ok(written.length > 500, 'The window gets no markup');
    const { JSDOM } = require(path.join(__dirname, '..', '..', 'node_modules', 'jsdom'));
    const win = new JSDOM(written).window.document;
    const scriptList = [...win.querySelectorAll('script')];
    assert.deepEqual(
      scriptList.filter(s => !s.src).map(s => s.textContent.slice(0, 40)),
      [],
      'Inline <script> is blocked by the CSP the window inherits from its opener',
    );
    assert.ok(
      scriptList.some(s => /\/js\/logviewer\.js/.test(s.src)),
      'logviewer.js is missing',
    );
    // The data is in the attribute, escaped: the JSON with its quotes arrives intact.
    assert.equal(win.body.dataset.base, 'http://localhost');
    assert.equal(typeof JSON.parse(win.body.dataset.i18n)['log.entries'], 'string');
    assert.equal(win.body.hasAttribute('data-auth'), false, 'The session signs the window in, not a token');
  } finally {
    w.close();
  }
});

test('a handler a part names loads that part alone', async () => {
  const { w, d } = await openUi();
  const before = w.fetch;
  /** @type {string[]} */
  const previews = [];
  w.fetch = (/** @type {string} */ url, /** @type {import('../helpers/ui').UiRequest} */ opt) => {
    if (!String(url).includes('/wanted-list/import/xml')) return before(url, opt);
    previews.push(String(url));
    return new Promise(() => {});
  };
  try {
    assert.equal(w.__registry.pendingPartOf('settings'), 'admin', 'Precondition: administration not loaded');
    // The import page comes with its own part, which is not the administration.
    await viewMounted(w, 'data');
    const field = d.getElementById('wanted-xml-data');
    Object.defineProperty(field, 'files', { configurable: true, value: [new w.File(['<INVENTORY/>'], 'liste.xml')] });
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => previews.length === 1), 'the wanted-list import ran');
    assert.equal(w.__registry.pendingPartOf('settings'), 'admin', 'the administration loaded along');
  } finally {
    w.close();
  }
});
