/**
 * The main flows with the keyboard alone, in real Chrome: adding a set, importing a CSV, deleting and
 * undoing, editing a part, creating a share. Only Tab, Shift+Tab, Enter, Escape, Delete and Ctrl+Z; text by
 * insertText, a file by the file dialog's protocol call (the only step no key can take). Each flow checks
 * that its target is reachable by Tab, that the order inside a dialog follows the page (one wrap back to
 * the start, nothing else jumps back) and where the focus goes when the dialog closes.
 *
 * Counter-checks (measured, patches under test-counterchecks/):
 *   A  in dialogs.js the focus return on closing removed → red: “add a set”, “edit a part” (focus on body)
 *   B  the Ctrl+Z listener in deletion.js removed → red: “delete and undo” (the set stays deleted)
 *   C  tabindex="1" on #add-price → red: “add a set” (the price field is skipped inside the dialog)
 *   D  the Delete shortcut of a tile (roving-grid.js) removed → red: “delete and undo” (nothing deleted)
 *   E  #csv-file back to display:none → red: “import a CSV” (the file field is not reachable by Tab)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection, catalogSet, holdsPart } = require('../helpers/inventory');

/** @type {Record<string, [string, number]>} key → code, virtual key code */
const KEYS = { Tab: ['Tab', 9], Enter: ['Enter', 13], Escape: ['Escape', 27], Delete: ['Delete', 46], z: ['KeyZ', 90] };
const SHIFT = 8;
const CTRL = 2;

/** A real key press via the DevTools protocol. @param {any} b @param {string} key @param {number} [modifiers] */
async function press(b, key, modifiers = 0) {
  const [code, vk] = KEYS[key];
  const text = key === 'Enter' ? { text: '\r' } : {};
  await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...text });
  await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
}

/** The focused element, readable in a message. */
const ACTIVE = `(() => { const a = document.activeElement; if (!a || a === document.body) return 'body';
  return a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''); })()`;

/** Tab until `sel` has the focus; fails with the path taken. @param {any} b @param {string} sel */
async function tabTo(b, sel, max = 120, modifiers = 0) {
  /** @type {string[]} */
  const path = [];
  for (let i = 0; i < max; i++) {
    if (await b.evaluate(`!!document.activeElement?.matches(${JSON.stringify(sel)})`)) return;
    await press(b, 'Tab', modifiers);
    path.push(await b.evaluate(ACTIVE));
  }
  assert.fail(`${sel} not reachable by Tab; path: ${path.slice(-12).join(' → ')}`);
}

/** Tabs `n` times inside the open dialog; returns stops outside it and jumps back other than the wrap.
 * @param {any} b @param {string} dialog */
async function orderInDialog(b, dialog, n = 30) {
  await b.evaluate('window.__order = [document.activeElement]; true');
  for (let i = 0; i < n; i++) {
    await press(b, 'Tab');
    await b.evaluate('window.__order.push(document.activeElement); true');
  }
  return b.evaluate(`(() => { const l = window.__order, d = document.querySelector(${JSON.stringify(dialog)});
    const out = l.filter(e => !d.contains(e)).map(e => 'outside: ' + (e.id || e.tagName));
    const stops = l.filter(e => d.contains(e) && e !== d && !e.matches('.modal'));
    // The one allowed jump back is the wrap to the dialog's first stop.
    const first = stops.reduce((a, e) => (a.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING ? e : a), stops[0]);
    for (let i = 1; i < stops.length; i++)
      if (stops[i - 1].compareDocumentPosition(stops[i]) & Node.DOCUMENT_POSITION_PRECEDING && stops[i] !== first)
        out.push('back to ' + (stops[i].id || stops[i].className || stops[i].tagName));
    // Every stop of the dialog comes in turn: one with its own tabindex would be skipped, not jumped back to.
    const reachable = [...d.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter(e =>
      e.tabIndex >= 0 && !e.disabled && !e.closest('[inert], details:not([open]) > :not(summary)') && e.checkVisibility());
    if (l.length > reachable.length + 1) for (const e of reachable) if (!l.includes(e)) out.push('skipped: ' + (e.id || e.className || e.tagName));
    return [...new Set(out)]; })()`);
}

/** The focus is on an element of the app, not lost to the page body. */
const FOCUS_KEPT = `(() => { const a = document.activeElement; return !!a && a !== document.body && !!a.closest('#app, #toasts'); })()`;

test('main flows with the keyboard alone', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `keyboard_${process.pid}`,
    holding: async (db, uid) => {
      await patternCollection(db, uid);
      // A catalog row of the CSV sync: a capture row ('api') of another account is no catalog entry.
      await catalogSet(db, '60000-1', {
        name: 'Feuerwache',
        year: 2024,
        theme: 'City',
        pieces: 300,
        provenance: 'csv',
      });
      await holdsPart(db, uid, '3001', { colorId: 4, quantity: 3 });
    },
    // Without mail no share can be sent; the server's answer is what a configured one gives.
    intercept: [
      { pattern: '*api/v2/shares*', contains: '/v2/shares', response: { success: true, mail_ready: true, shares: [] } },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  /** From the top of the page: the skip link is the first stop. @param {string} hash */
  const fromTop = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
    await settle();
    await b.evaluate('document.activeElement?.blur(); scrollTo(0, 0); true');
  };

  await t.test('add a set', async () => {
    await fromTop('#/sammlung');
    const opener = '#tab-gallery [data-click="openCapture"][data-arg="set"]';
    await tabTo(b, opener);
    await press(b, 'Enter');
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'add dialog');
    assert.equal(await b.evaluate(ACTIVE), 'input#add-num', 'the focus starts in the number field');
    assert.deepEqual(await orderInDialog(b, '#add-set-modal'), [], 'order inside the dialog');
    // Submitting empty: the message stands at the field, the focus on it.
    await tabTo(b, '#btn-add');
    await press(b, 'Enter');
    await until(
      `document.activeElement?.id === 'add-num' && document.getElementById('add-num').getAttribute('aria-invalid') === 'true'`,
      'error at the field',
    );
    await b.tab('Input.insertText', { text: '60000-1' });
    await tabTo(b, '#btn-add');
    await press(b, 'Enter');
    await until(`!!document.querySelector('#gallery [data-arg="60000-1"]')`, 'the new set', 300);
    await until(`!document.getElementById('add-set-modal').classList.contains('open')`, 'dialog closed');
    assert.equal(await b.evaluate(FOCUS_KEPT), true, `focus after closing: ${await b.evaluate(ACTIVE)}`);
    // Escape closes, the focus goes back to the button that opened it.
    await b.evaluate(`document.querySelector(${JSON.stringify(opener)}).focus(); true`);
    await press(b, 'Enter');
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'add dialog again');
    await press(b, 'Escape');
    await until(`!document.getElementById('add-set-modal').classList.contains('open')`, 'closed by Escape');
    assert.equal(
      await b.evaluate(`document.activeElement?.matches(${JSON.stringify(opener)})`),
      true,
      `focus: ${await b.evaluate(ACTIVE)}`,
    );
  });

  await t.test('import a CSV', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keyboard-'));
    const file = path.join(dir, 'sets.csv');
    fs.writeFileSync(file, 'set_number,quantity\n21318-1,1\n');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    await fromTop('#/sammlung');
    await tabTo(b, '#tab-gallery details.import-menu > summary');
    await press(b, 'Enter');
    await until(`document.querySelector('#tab-gallery details.import-menu').open`, 'import menu open');
    await tabTo(b, '#csv-file', 12);
    // The file dialog itself is the browser's; the protocol call stands in for choosing in it.
    const { root } = await b.tab('DOM.getDocument', { depth: 0 });
    const { nodeId } = await b.tab('DOM.querySelector', { nodeId: root.nodeId, selector: '#csv-file' });
    await b.tab('DOM.setFileInputFiles', { nodeId, files: [file] });
    await until(`document.getElementById('csv-preview-modal').classList.contains('open')`, 'import preview', 200);
    assert.equal(await b.evaluate(ACTIVE), 'button#csvp-cancel.btn.btn-secondary', 'the safe choice has the focus');
    assert.deepEqual(await orderInDialog(b, '#csv-preview-modal', 12), [], 'order inside the preview');
    await tabTo(b, '#csvp-start', 12);
    await press(b, 'Enter');
    await until(`document.getElementById('progress-overlay').classList.contains('open')`, 'progress', 100);
    await until(`!document.getElementById('btn-close-import').hidden`, 'import done', 300);
    await tabTo(b, '#btn-close-import', 20);
    await press(b, 'Enter');
    await until(`!document.getElementById('progress-overlay').classList.contains('open')`, 'progress closed');
    assert.equal(await b.evaluate(FOCUS_KEPT), true, `focus after the import: ${await b.evaluate(ACTIVE)}`);
  });

  await t.test('delete and undo', async () => {
    await fromTop('#/sammlung');
    await settle();
    const count = `document.querySelectorAll('#gallery .sc').length`;
    const before = await b.evaluate(count);
    await tabTo(b, '#gallery .tile-open[aria-keyshortcuts~="Delete"]');
    const name = await b.evaluate(`document.activeElement.closest('.sc').dataset.arg`);
    await press(b, 'Delete');
    await until(`!document.querySelector('#gallery .sc[data-arg="${name}"]')`, 'set deleted');
    assert.equal(await b.evaluate(FOCUS_KEPT), true, `focus after deleting: ${await b.evaluate(ACTIVE)}`);
    assert.equal(
      await b.evaluate(`!!document.querySelector('#toasts .toast-action[data-undo]')`),
      true,
      'undo offered',
    );
    await press(b, 'z', CTRL);
    await until(`!!document.querySelector('#gallery .sc[data-arg="${name}"]')`, 'set back after Ctrl+Z', 200);
    assert.equal(await b.evaluate(count), before);
  });

  await t.test('edit a part', async () => {
    await fromTop('#/teile');
    await until(`!!document.querySelector('#tab-parts .man-tile .tile-open')`, 'manual part');
    const tile = '#tab-parts .man-tile .tile-open';
    await tabTo(b, tile);
    await press(b, 'Enter');
    await until(
      `document.getElementById('man-detail-modal').classList.contains('open') && !!document.getElementById('man-det-qty')`,
      'part detail',
    );
    assert.deepEqual(await orderInDialog(b, '#man-detail-modal'), [], 'order inside the part detail');
    const qty = await b.evaluate(`document.getElementById('man-det-qty').value`);
    await tabTo(b, '#man-detail-modal [data-click="manQtyChange"][data-arg="1"]', 30);
    await press(b, 'Enter');
    await until(`document.getElementById('man-det-qty').value === '${Number(qty) + 1}'`, 'quantity raised');
    await settle();
    await press(b, 'Escape');
    await until(`!document.getElementById('man-detail-modal').classList.contains('open')`, 'detail closed');
    assert.equal(
      await b.evaluate(`document.activeElement?.matches(${JSON.stringify(tile)})`),
      true,
      `focus: ${await b.evaluate(ACTIVE)}`,
    );
  });

  await t.test('create a share', async () => {
    await fromTop('#/sammlung');
    await tabTo(b, '.ntab[data-tab="more"]');
    await press(b, 'Enter');
    await until(`document.getElementById('tab-more').classList.contains('active')`, 'page „Mehr“');
    await tabTo(b, '.more-item[data-arg="shares"]');
    await press(b, 'Enter');
    // A page stays hidden until its stylesheet is there; until then Tab passes it by.
    await until(
      `(f => f && !f.disabled && f.checkVisibility({ visibilityProperty: true }))(document.getElementById('shares-form'))`,
      'shares',
    );
    await tabTo(b, '#share-email', 20);
    await b.tab('Input.insertText', { text: 'gast@example.org' });
    await press(b, 'Tab');
    assert.equal(await b.evaluate(ACTIVE), 'input#share-invitee', 'the name follows the address');
    await b.tab('Input.insertText', { text: 'Gast' });
    await tabTo(b, '#share-invite', 20);
    await press(b, 'Enter');
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(t => /gast@example.org/.test(t.textContent))`,
      'invitation sent',
    );
    assert.equal(await b.evaluate(FOCUS_KEPT), true, `focus after inviting: ${await b.evaluate(ACTIVE)}`);
    // Shift+Tab goes back the same way.
    await tabTo(b, '#share-email', 20, SHIFT);
  });
});
