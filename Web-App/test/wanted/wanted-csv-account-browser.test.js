/**
 * The CSV import of the wishlist writes into the account chosen in the field „Für Konto“
 * — like capturing a single wishlist item next to it. The
 * type check found the error: selectedOwner() was called without a field identifier
 * and always delivered „no account“.
 *
 * Counter-check (measured 05.11.2026, bundle rebuilt): in importWantedCsv
 * again `selectedOwner()` without an identifier → red: “wishlist: CSV import into the selected account”
 * (owner_user_id was missing in the form).
 *
 * The same page at 1280 px: the account names fit into „Konto“, and the trash button of a wanted
 * row is visible without the pointer on it (with a mouse it used to appear only on hover).
 * Counter-checks (measured 02.12.2026, each alone):
 *   A  #mk-owner-box back to max-150 → red: „account names fit“
 *   B  @media (hover:hover){.mk-row .ca{opacity:.6} …} removed → red: „delete button visible“
 * Counter-check (planned, verify in test phase):
 *   C  the confirmDelete() in uploadCsv (components.js) removed → red: “wishlist: CSV import into the selected
 *      account” (no question before the upload)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('wishlist: CSV import into the selected account', { timeout: 120_000 }, async t => {
  const app = await startApp(t, { name: `mkcsv_${process.pid}`, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // The startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  const kid = (await db.get('SELECT id FROM users WHERE username = $1', [`mkcsv_${process.pid}_kind`])).id;
  await b.evaluate(`location.hash = '#/merkliste'; true`);
  // The account field appears as soon as the household members are loaded.
  await until(
    `[...document.querySelectorAll('#mk-owner option')].some(o => o.value === '${kid}')
    && getComputedStyle(document.getElementById('mk-owner-box')).display !== 'none'`,
    'Konto-Feld',
  );
  await t.test('account names fit into the field', async () => {
    // The longest name against the select's inner width, measured in its own font.
    const room = await b.evaluate(`(() => {
      const sel = document.getElementById('mk-owner');
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;white-space:pre;visibility:hidden';
      probe.style.font = getComputedStyle(sel).font;
      document.body.append(probe);
      const widest = Math.max(...[...sel.options].map(o => { probe.textContent = o.text; return probe.getBoundingClientRect().width; }));
      probe.remove();
      const cs = getComputedStyle(sel);
      return sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - widest; })()`);
    assert.ok(room >= 0, `account names fit (${room.toFixed(1)} px short)`);
  });

  await t.test('the delete button of a wanted row is visible without hovering', async () => {
    await until(`!!document.querySelector('.mk-row .ca')`, 'wanted row');
    // Headless Chrome reports hover:none and CDP cannot emulate a mouse; so the page gets the rules a
    // desktop with a mouse would apply: (hover:hover) blocks unwrapped, (hover:none) blocks dropped.
    await b.evaluate(`(() => {
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch { continue; }
        for (let i = rules.length - 1; i >= 0; i--) {
          const r = rules[i];
          if (!(r instanceof CSSMediaRule)) continue;
          if (/^\\(hover:\\s*none\\)$/.test(r.conditionText)) sheet.deleteRule(i);
          else if (/^\\(hover:\\s*hover\\)$/.test(r.conditionText)) {
            const inner = [...r.cssRules].map(x => x.cssText);
            sheet.deleteRule(i);
            for (const text of inner.reverse()) sheet.insertRule(text, i);
          }
        }
      }
      return true; })()`);
    await b.tab('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    assert.equal(await b.evaluate(`document.querySelector('.mk-row').matches(':hover')`), false);
    const opacity = await b.evaluate(`Number(getComputedStyle(document.querySelector('.mk-row .ca')).opacity)`);
    assert.ok(opacity >= 0.5, `delete button visible (opacity ${opacity})`);
  });

  // Intercept the upload instead of sending it to the server: what is checked is what the UI sends.
  await b.evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.__upload = null;
    window.fetch = (url, o) => {
      if (!String(url).includes('/v2/wanted/import/csv')) return original(url, o);
      window.__upload = Object.fromEntries([...o.body.entries()].filter(([k]) => k !== 'file'));
      return Promise.resolve(new Response(JSON.stringify({ success: true, total: 0, added: 0, skipped: 0 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }));
    };
    const sel = document.getElementById('mk-owner'); sel.value = '${kid}';
    const feld = document.getElementById('mk-csv-file');
    const dt = new DataTransfer(); dt.items.add(new File(['Set;Zustand\\n10294-1;N\\n'], 'liste.csv', { type: 'text/csv' }));
    feld.files = dt.files;
    feld.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
  // The import cannot be undone, so it asks first; nothing is sent before the answer.
  await until(`document.getElementById('confirm-modal').classList.contains('open')`, 'Import-Rückfrage');
  assert.equal(await b.evaluate(`window.__upload`), null, 'sent before the question was answered');
  await b.evaluate(`document.getElementById('cd-confirm').click(); true`);
  await until(`window.__upload !== null`, 'Upload gesendet');
  assert.deepEqual(await b.evaluate(`window.__upload`), { owner_user_id: String(kid) }, 'target account in the upload');
});
