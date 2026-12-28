/**
 * The keyboard in forms and lists, in real Chrome in the household with a sub-account: Enter submits from
 * every field, Esc discards a draft, Delete deletes, focus returns after "undo", filters sit behind their
 * button, the sets table sorts and names its buttons.
 *
 * Counter-checks (each alone, bundle rebuilt; A–O measured 14.11.2026 in the former
 * keyboard-filter-large-font-browser.test.js, G and P again 14.12.2026 here; H names the one subtest
 * that compares the counts):
 *   A  set form without data-submit → red: “Enter from every field” (add-qty does not submit)
 *   B  closeCapture() without form.reset() → red: “Esc discards the draft” (price “12”) and
 *      “Enter from every field” (the hint “schon da” stays, Enter opens the set)
 *   D  catalog again without .filter-bar → red: “filters behind the button” (catalog: search and four fields)
 *   E  without the label .delbtn[data-key-hint]::before → red: “Delete deletes”; hover:none rule again without
 *      :not(:focus-visible) → red: same place (trash invisible)
 *   F  SET_SORTS without name_desc → red: “table of the sets” (not sorted descending); action buttons
 *      again without set names → red: same place
 *   G  acquisitionPrice() without the gift branch → red: “gift and minifig count” (“0,00 €”)
 *   H  the minifigure count again from /v2/minifigs?source=set → red: “gift and minifig count”
 *   O  focusIfPresent() without el.focus() → red: “focus after undo” (stays on the heading)
 *   P  #tab-monitor .mon-buttons .btn without hyphens:manual → red: “cancel on one line” (42 > 33 px)
 *
 * Counter-checks (17.12.2026, intended):
 *   Q  `value_desc` dropped from VALUE_SORTS in src/sets/read.ts → red: “table of the sets” (market value
 *      not sorted descending)
 *   R  the sticky rule `main .tw > .dt > thead th` removed from styles.css → red: “table of the sets”
 *      (column heads scroll away)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { text, CLOSE, size, go, taste } = require('../helpers/browser-steps');

const addOpenSet = `(() => { document.querySelector('#tab-gallery [data-click="openCapture"][data-arg="set"]').click(); return true; })()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function enterFromEachField(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  const requests = () =>
    b.eventList.filter(
      e =>
        e.method === 'Network.requestWillBeSent' &&
        e.params.request.method === 'GET' &&
        /\/api\/v2\/sets\/21318-1$/.test(e.params.request.url),
    ).length;
  for (const field of ['add-num', 'add-qty', 'add-price', 'add-date']) {
    await b.evaluate(CLOSE);
    await b.evaluate(addOpenSet);
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'Dialog open');
    await b.evaluate(`(() => { document.getElementById('add-num').value = '21318-1';
      document.getElementById('${field}').focus(); return true; })()`);
    const prior = requests();
    await taste(b, 'Enter', 13);
    await until(`!document.getElementById('add-unknown').hidden`, `Enter from ${field} does not submit`, 50);
    await a.settle(2000);
    assert.equal(requests() - prior, 1, `Enter from ${field}: queries`);
    assert.match(await b.evaluate(text('#add-unknown')), /schon in deiner Sammlung/);
  }
  // Part and minifigure: without a number the dialog reports it at the number field (the required check before
  // sending), submitted from the price field.
  for (const [hash, type, field, result, message] of [
    ['#/teile', 'part', 'ap-price-inline', 'ap-num-inline-error', 'Teilenummer erforderlich'],
    ['#/minifiguren', 'fig', 'af-price-inline', 'af-num-inline-error', 'Figur-Nummer erforderlich'],
  ]) {
    await go(a, hash, `document.querySelector('.tab.active [data-arg="${type}"][data-click="openCapture"]')`, type);
    await b.evaluate(`(() => { document.querySelector('.tab.active [data-click="openCapture"][data-arg="${type}"]').click();
      const r = document.getElementById('${result}'); if (r) r.textContent = ''; document.getElementById('${field}').focus();
      return true; })()`);
    await taste(b, 'Enter', 13);
    await until(`/erforderlich/.test(${text(`#${result}`)})`, `Enter from ${field}`, 50);
    assert.equal(await b.evaluate(text(`#${result}`)), message);
  }
  await b.evaluate(CLOSE);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function draftDiscarded(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(addOpenSet);
  await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'Dialog open');
  await b.evaluate(`(() => { document.getElementById('add-num').value = '10276-1';
    const p = document.getElementById('add-price'); p.value = '12'; p.focus(); return true; })()`);
  await taste(b, 'Escape', 27);
  await until(`!document.getElementById('add-set-modal').classList.contains('open')`, 'Esc closes');
  await b.evaluate(addOpenSet);
  const m =
    await b.evaluate(`({ price: document.getElementById('add-price').value, nr: document.getElementById('add-num').value,
    date: document.getElementById('add-date').value,
    cancel: [...document.querySelectorAll('#add-set-modal .capture-footer .btn')].map(k => k.textContent.trim()) })`);
  assert.deepEqual([m.price, m.nr], ['', ''], `Esc does not discard the draft: ${JSON.stringify(m)}`);
  assert.match(m.date, /^\d{4}-\d{2}-\d{2}$/, 'Purchase date is back to today');
  assert.deepEqual(m.cancel, ['Abbrechen', 'Hinzufügen']);
  await b.evaluate(`document.querySelector('#add-set-modal .capture-footer .btn.btn-secondary').click(); true`);
  await until(`!document.getElementById('add-set-modal').classList.contains('open')`, '„Abbrechen“ closes');
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function filterButton(_t, a) {
  const { b, until } = a;
  // Filter button and search stand alike; the collection additionally offers cards/list (.vtgl), like the parts.
  /** @param {string} sel */
  const rowList = sel =>
    b.evaluate(`[...document.querySelector('${sel} .filter-bar').children].filter(e => e.checkVisibility() && e.getBoundingClientRect().width > 2 && !e.matches('.vtgl'))
      .map(e => e.matches('.filter-button') ? 'Filter' + Math.round(e.getBoundingClientRect().width) : e.matches('.search-field') ? 'Suche' : e.tagName)`);
  try {
    for (const width of [390, 320]) {
      await size(b, width, true);
      await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
      const pattern = await rowList('#tab-gallery');
      for (const [hash, tab, ready] of [
        ['#/katalog', '#tab-catalog', '#catalog-grid .sc'],
        ['#/merkliste', '#tab-wanted', '#mk-list .mk-row'],
      ]) {
        await go(a, hash, `!!document.querySelector('${ready}')`, tab);
        assert.deepEqual(await rowList(tab), pattern, `${tab} at ${width} px`);
        await b.evaluate(`document.querySelector('${tab} .filter-button').click(); true`);
        await until(
          `document.querySelector('${tab} .filter-bar > select').checkVisibility()`,
          `${tab}: Filter aufgeklappt`,
        );
        await b.evaluate(`document.querySelector('${tab} .filter-button').click(); true`);
      }
    }
  } finally {
    await size(b, 1280, false);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function entfDeletes(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(`document.getElementById('gs').focus(); true`);
  for (let i = 0; i < 12; i++) {
    await taste(b, 'Tab', 9);
    if (await b.evaluate(`document.activeElement.matches('#gallery .sc .tile-open')`)) break;
  }
  await until(`document.activeElement.matches('#gallery .sc .tile-open')`, 'Card reached with Tab', 5);
  const m =
    await b.evaluate(`(() => { const d = document.activeElement.closest('.sc').querySelector('.delbtn'), r = d.getBoundingClientRect();
    return { width: r.width, deckend: getComputedStyle(d.parentElement).opacity, label: getComputedStyle(d, '::before').content }; })()`);
  assert.ok(m.width > 0 && m.deckend === '1', `Trash button invisible: ${JSON.stringify(m)}`);
  assert.equal(m.label, '"Entf löscht"');
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function setsTable(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(`document.getElementById('vl').click(); true`);
  await until(`!!document.querySelector('#gallery table')`, 'Table');
  try {
    const t = await b.evaluate(`(() => { const head = [...document.querySelectorAll('#gallery thead th')];
      const z = document.querySelector('#gallery tr[data-arg="10294-1"]');
      return { headers: head.map(k => k.textContent.trim()), cells: z.children.length,
        date: z.children[head.findIndex(k => k.textContent.trim() === 'Gekauft am')]?.textContent.trim(),
        names: [...z.querySelectorAll('.rows-actions button')].map(k => k.getAttribute('aria-label')),
        bunt: !!z.querySelector('.rows-actions [fill^="#"]') }; })()`);
    assert.equal(t.headers.length, t.cells, 'Columns without a header');
    assert.deepEqual(
      t.headers.filter((/** @type {string} */ k) => !k),
      [],
      `empty column headers: ${JSON.stringify(t.headers)}`,
    );
    assert.ok(!t.headers.includes('In der App eingetragen'), 'Recording date instead of purchase date');
    assert.equal(t.date, '01.06.2026', 'Kaufdatum');
    assert.deepEqual(t.names, ['Teile von Titanic neu importieren', 'Titanic löschen']);
    assert.equal(t.bunt, false, 'colorful symbol in the row');

    const sequence = `[...document.querySelectorAll('#gallery tbody tr')].map(z => z.children[2].textContent.trim())`;
    const state = `document.querySelector('#gallery [data-arg="name"]').closest('th').getAttribute('aria-sort')`;
    await b.evaluate(`document.querySelector('#gallery [data-click="sortSets"][data-arg="name"]').click(); true`);
    await until(`${state} === 'ascending'`, 'Name aufsteigend');
    const opened = await b.evaluate(sequence);
    assert.deepEqual(
      opened,
      [...opened].sort((x, y) => x.localeCompare(y, 'de')),
    );
    await b.evaluate(`document.querySelector('#gallery [data-click="sortSets"][data-arg="name"]').click(); true`);
    await until(`${state} === 'descending'`, 'Name descending');
    await a.settle();
    assert.deepEqual(await b.evaluate(sequence), [...opened].reverse(), 'not sorted descending');
    assert.equal(
      await b.evaluate(`document.activeElement.dataset.arg`),
      'name',
      'Focus not on the header after sorting',
    );

    // Money columns sort on the server too, the largest first; the head stays in view.
    const known = ['75192-1', '10294-1', '21318-1', '10300-1'];
    const order = `[...document.querySelectorAll('#gallery tbody tr')].map(z => z.dataset.arg).filter(n => ${JSON.stringify(known)}.includes(n))`;
    const column = (/** @type {string} */ f) =>
      `document.querySelector('#gallery [data-arg="${f}"]').closest('th').getAttribute('aria-sort')`;
    await b.evaluate(`document.querySelector('#gallery [data-click="sortSets"][data-arg="value"]').click(); true`);
    await until(`${column('value')} === 'descending'`, 'Marktwert absteigend');
    await a.settle();
    assert.deepEqual(await b.evaluate(order), known, 'market value not sorted descending');
    await b.evaluate(`document.querySelector('#gallery [data-click="sortSets"][data-arg="pnl"]').click(); true`);
    await until(`${column('pnl')} === 'descending'`, 'Gewinn absteigend');
    await a.settle();
    assert.deepEqual((await b.evaluate(order)).slice(0, 2), ['75192-1', '10294-1'], 'profit not sorted descending');
    assert.equal(
      await b.evaluate(`getComputedStyle(document.querySelector('#gallery thead th')).position`),
      'sticky',
      'column heads scroll away',
    );
  } finally {
    await b.evaluate(`(() => { const s = document.getElementById('gsort'); s.value = 'added_desc';
      s.dispatchEvent(new Event('change')); document.getElementById('vg').click(); return true; })()`);
    await a.settle();
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function giftAndMinifigs(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(`document.getElementById('vl').click(); true`);
  await until(`!!document.querySelector('#gallery tr[data-arg="10300-1"]')`, 'Table');
  const table =
    await b.evaluate(`(() => { const i = [...document.querySelectorAll('#gallery thead th')].findIndex(k => k.textContent.trim() === 'Minifiguren');
    return document.querySelector('#gallery tr[data-arg="10300-1"]').children[i].textContent.trim(); })()`);
  await b.evaluate(`document.getElementById('vg').click(); true`);
  await until(`!!document.querySelector('#gallery .sc[data-arg="10300-1"]')`, 'Karten');
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="10300-1"]').click(); true`);
  await until(`!!document.querySelector('#m-sparkline-content svg')`, 'Set-Detail');
  await a.settle();
  const d = await b.evaluate(`({ purchase: ${text('#m-acq-summary')}, minifigs: ${text('#m-minifigs-val')} })`);
  assert.match(d.purchase, /Geschenk/);
  assert.doesNotMatch(d.purchase, /0,00/, 'purchase price 0 shown as an amount');
  assert.equal(table, '4', 'Test data: catalog knows 4 minifigs');
  assert.equal(d.minifigs, table, 'Table and detail count differently');
  await b.evaluate(CLOSE);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function undoFocus(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'Sammlung');
  await b.evaluate(`(() => { const k = document.querySelector('#gallery .sc[data-arg="75192-1"]'); k.querySelector('.tile-open').focus();
    k.querySelector('.delbtn').click(); return true; })()`);
  // Restorable: no question (js/components/deletion.js).
  await until(`!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'deleted');
  await a.settle();
  await b.evaluate(
    `(() => { const k = [...document.querySelectorAll('#toasts .toast-action')].at(-1); k.focus(); k.click(); return true; })()`,
  );
  await until(`!!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'restored');
  await until(`document.activeElement?.dataset?.arg === '75192-1'`, 'Focus on the restored card', 60);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function cancelSingleLine(_t, a) {
  const { b, until } = a;
  await go(a, '#/hintergrund', `!!document.querySelector('#jobs-card .mon-single')`, 'Hintergrund');
  await b.evaluate(`document.querySelectorAll('#tab-monitor details').forEach(d => { d.open = true; }); true`);
  await until(
    `[...document.querySelectorAll('#jobs-card .mon-buttons .btn')].some(k => k.textContent.trim() === 'Abbrechen')`,
    'Cancel',
  );
  const h = await b.evaluate(`(() => { const k = [...document.querySelectorAll('#jobs-card .mon-buttons .btn')];
    const height = t => Math.max(...k.filter(x => x.textContent.trim() === t).map(x => x.getBoundingClientRect().height));
    return { cancel: height('Abbrechen'), now: height('Jetzt starten') }; })()`);
  assert.ok(h.cancel <= h.now + 1, `„Abbrechen“ bricht um: ${JSON.stringify(h)}`);
}

test('keyboard in forms and lists', { concurrency: 1, timeout: 600_000 }, async t => {
  const name = `r24k_${process.pid}`;
  let kid = 0;
  const a = await startApp(t, {
    name,
    allDesigns: true,
    holding: async (db, uid) => {
      kid = await patternHousehold(db, uid);
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('exchange_rates', NOW() + interval '6 hours')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'exchange_rates' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, kid: number) => Promise<void>][]} */
  const checks = [
    ['Enter from every field', enterFromEachField],
    ['Esc discards the draft, “cancel”', draftDiscarded],
    ['filters behind the button', filterButton],
    ['Delete deletes', entfDeletes],
    ['table of the sets', setsTable],
    ['gift and minifig count', giftAndMinifigs],
    ['focus after undo', undoFocus],
    ['cancel on one line', cancelSingleLine],
  ];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), kid));
});
