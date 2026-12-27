/**
 * The add dialog finds a set by name: typing „Falcon“ in the set-number field lists catalog
 * matches as an ARIA combobox; arrow keys move the active option, Enter takes it into the field
 * instead of submitting, Escape closes only the list. The currency pickers offer one list, CHF
 * first, the same as the server's (src/contract/currencies.ts).
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  attachSetSuggest() call removed from set-add.js → red: “typing a name lists matches”
 *   B  in set-suggest.js the Enter branch without preventDefault() → red: “Enter takes the
 *      active option” (the form submits and the dialog closes)
 *   C  mark() without aria-activedescendant → red: “ArrowDown marks the first option”
 *   D  dialogs.js without the exception for an expanded combobox → red: “Escape closes only
 *      the list”
 *   E  DKK removed from CURRENCIES in currencies.js → red: “one currency list, CHF first”
 *   F  (01.12.2026) attachSetSuggest() call removed from wanted.js → red: “the wanted list
 *      finds a set by name …” (no suggestions)
 *   G  (01.12.2026) the wanted row back to a <div> without data-submit → red: “… and Enter
 *      adds it” (nothing is sent)
 *   H  searchedPart() always the whole field → red: “the build list searches the part after …”
 *   I  status.none() and status.found() empty → red: “a name nobody knows says so …”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { buildAndRequire } = require('../helpers/sources');

/** @param {string} k @param {string} code @param {number} vk */
const key = (k, code, vk) => ({ key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
const DOWN = key('ArrowDown', 'ArrowDown', 40);
const ENTER = { ...key('Enter', 'Enter', 13), text: '\r' };
const ESC = key('Escape', 'Escape', 27);

test('add dialog and wanted list: catalog suggestions and one currency list', { timeout: 180_000 }, async t => {
  const a = await startApp(t, {
    name: `suggest_${process.pid}`,
    currency: null,
    holding: async db => {
      // Without BrickLink access the alarm page shows no fields.
      await require('../helpers/inventory').bricklinkAccess();
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (158,'Star Wars') ON CONFLICT DO NOTHING`);
      for (const [n, name, year] of [
        ['75192-1', 'Millennium Falcon', 2017],
        ['75257-1', 'Millennium Falcon', 2019],
        ['10497-1', 'Galaxy Explorer', 2022],
      ])
        await db.run(
          `INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source) VALUES ($1,$2,$3,158,100,'csv') ON CONFLICT DO NOTHING`,
          [n, name, year],
        );
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  const press = async (/** @type {Record<string, unknown>} */ k) => {
    await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
  };
  const state = () =>
    b.evaluate(`(() => {
      const f = document.getElementById('add-num'), l = document.getElementById('add-num-list');
      return { role: f.getAttribute('role'), expanded: f.getAttribute('aria-expanded'),
        controls: f.getAttribute('aria-controls'), active: f.getAttribute('aria-activedescendant'),
        listHidden: l.hidden, options: [...l.querySelectorAll('[role=option]')].map(o => o.textContent.trim()),
        value: f.value, open: document.getElementById('add-set-modal').classList.contains('open'),
        unknown: !document.getElementById('add-unknown').hidden };
    })()`);

  await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
  await until(`document.activeElement?.id === 'add-num'`, 'add dialog with the cursor in the number');

  await t.test('typing a name lists matches', async () => {
    await b.tab('Input.insertText', { text: 'Falcon' });
    await until(`!document.getElementById('add-num-list').hidden`, 'suggestions', 100);
    const s = await state();
    assert.equal(s.role, 'combobox');
    assert.equal(s.controls, 'add-num-list');
    assert.equal(s.expanded, 'true');
    assert.equal(s.options.length, 2, JSON.stringify(s.options));
    assert.ok(
      s.options.every((/** @type {string} */ o) => o.includes('Millennium Falcon')),
      JSON.stringify(s.options),
    );
  });

  await t.test('ArrowDown marks the first option', async () => {
    await press(DOWN);
    const s = await state();
    assert.equal(s.active, 'add-num-list-0', 'ArrowDown marks the first option');
    assert.equal(await b.evaluate(`document.activeElement.id`), 'add-num', 'focus stays in the field');
  });

  await t.test('Enter takes the active option', async () => {
    await press(ENTER);
    // A submit would start the add request; once requests are quiet the dialog must still be open.
    await settle(3000);
    const s = await state();
    assert.match(s.value, /^75\d{3}-1$/, 'Enter takes the active option');
    assert.equal(s.listHidden, true);
    assert.equal(s.expanded, 'false');
    assert.equal(s.unknown, false, 'nothing was submitted');
    assert.equal(s.open, true, 'the dialog stays open');
  });

  await t.test('Escape closes only the list', async () => {
    await b.evaluate(`const f = document.getElementById('add-num'); f.value = ''; f.focus(); true`);
    await b.tab('Input.insertText', { text: 'Galaxy' });
    await until(`!document.getElementById('add-num-list').hidden`, 'suggestions', 100);
    await press(ESC);
    const s = await state();
    assert.equal(s.listHidden, true, 'the list closed');
    assert.equal(s.open, true, 'Escape closes only the list');
  });

  await t.test('a name nobody knows says so, the number of hits is announced', async () => {
    const said = `document.querySelector('#add-num-list + [role="status"]').textContent`;
    const type = async (/** @type {string} */ text) => {
      await b.evaluate(
        `document.getElementById('add-num').value = ''; document.getElementById('add-num').focus(); true`,
      );
      await b.tab('Input.insertText', { text });
    };
    await type('Falcon');
    await until(`${said} === '2 Vorschläge'`, 'the number of hits', 100);
    await type('Zzyzx');
    await until(`${said} === 'Kein Set im Katalog passt dazu.'`, 'no hits', 100);
    assert.equal((await state()).expanded, 'false');
    await b.evaluate(`document.activeElement.blur(); true`);
    await until(`${said} === ''`, 'gone with the focus', 100);
  });

  await t.test('the build list searches the part after the last comma, the price alarm finds by name', async () => {
    await b.evaluate(`document.querySelector('#add-set-modal [data-dialog-close]').click(); true`);
    for (const [hash, id, typed, want] of [
      ['#/bauliste', 'pl-setnr', '75192-1, Galaxy', '75192-1, 10497-1'],
      ['#/alarme', 'alert-new-set', 'Galaxy', '10497-1'],
    ]) {
      await b.evaluate(`location.hash = '${hash}'; true`);
      await until(`document.getElementById('${id}')?.checkVisibility({ visibilityProperty: true })`, id);
      await settle();
      await b.evaluate(`document.getElementById('${id}').focus(); true`);
      await b.tab('Input.insertText', { text: typed });
      await until(
        `document.querySelector('#${id}').parentElement.querySelector('[role="option"]')`,
        `${id}: a name`,
        100,
      );
      await press(DOWN);
      await press(ENTER);
      assert.equal(await b.evaluate(`document.getElementById('${id}').value`), want);
    }
  });

  await t.test('the wanted list finds a set by name and Enter adds it', async () => {
    // Should it stay red: what took the focus and what the search answered tells the cause.
    await b.evaluate(`window.trace = []; {
      const note = (...x) => window.trace.push([Math.round(performance.now()), ...x]);
      for (const e of ['focusin', 'focusout', 'input'])
        document.addEventListener(e, ev => note(e, ev.target.id || ev.target.className || ev.target.tagName), true);
      const send = window.fetch;
      window.fetch = async (...a) => {
        const url = String(a[0]?.url ?? a[0]);
        note('request', url);
        const r = await send(...a).catch(e => { note('failed', url, e.name); throw e; });
        if (url.includes('/catalog/sets')) r.clone().text().then(x => note('answer', r.status, x.slice(0, 200)));
        return r;
      };
    } true`);
    await b.evaluate(`document.querySelector('.ntab[data-tab="wanted"]').click(); true`);
    // Laid out is not enough: until its stylesheet applies the page is hidden, and focus() does nothing.
    await until(`document.getElementById('mk-num')?.checkVisibility({ visibilityProperty: true })`, 'wanted list');
    await b.evaluate(`document.getElementById('mk-num').focus(); true`);
    await b.tab('Input.insertText', { text: 'Galaxy' });
    await until(`!document.getElementById('mk-num-list').hidden`, 'the wanted list finds a set by name …', 100).catch(
      async e => {
        e.message += `\nTrace: ${await b.evaluate(`JSON.stringify([document.activeElement?.id, document.getElementById('mk-num').value, window.trace])`)}`;
        throw e;
      },
    );
    await press(DOWN);
    await press(ENTER);
    assert.equal(await b.evaluate(`document.getElementById('mk-num').value`), '10497-1');
    await press(ENTER);
    await until(
      `document.getElementById('mk-list').textContent.includes('Galaxy Explorer') && document.getElementById('mk-num').value === ''`,
      '… and Enter adds it',
      100,
    );
  });

  await t.test('one currency list, CHF first', async () => {
    const server = [...buildAndRequire()('src/contract/currencies.js').CURRENCY_LIST];
    assert.equal(server[0], 'CHF');
    // The vouchers', the profile's and the administration's pickers come with their parts (on-demand.js);
    // the wizard's only loads while the setup is open (setup-start-browser.test.js checks it there).
    for (const [path, id] of [
      ['gutscheine', 'v-currency'],
      ['konto', 's-cur'],
      ['verwaltung', 'mon-default-currency'],
    ]) {
      await b.evaluate(`location.hash = '#/${path}'; true`);
      await until(`document.getElementById('${id}')?.options.length > 0`, id);
    }
    const pickers = await b.evaluate(`['add-currency', 'v-currency', 's-cur', 'mon-default-currency']
      .map(id => [...document.getElementById(id).options].map(o => o.value))`);
    for (const p of pickers) assert.deepEqual(p, server, 'one currency list, CHF first');
    assert.equal(await b.evaluate(`document.getElementById('add-currency').value`), 'CHF', 'CHF preselected');
  });
});
