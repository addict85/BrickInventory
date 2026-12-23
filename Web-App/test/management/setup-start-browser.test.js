/**
 * The setup wizard only opens by itself over an EMPTY collection
 * (or as long as the initial password applies). Over a filled collection
 * it stays closed, and the hint banner about the Rebrickable key says so. Its
 * text does not promise „bleibt leer“, and the headings follow the level.
 *
 * Counter-checks (measured on 03.11.2026):
 *   A  the inventory check removed in checkSetup() → red: “filled
 *      collection: no wizard, but the banner”
 *   B  the Rebrickable heading again <h3> → red: “empty collection:
 *      wizard, text and headings” (levels 3,2,2; axe alone stayed
 *      green here, because in the empty state an h2 stands before it)
 *   C  setup.rb_hint again „… bleibt die Sammlung leer …“ → red: the same check
 *   D  (04.11.) in setupSource the check for an empty field removed
 *      → red: “check key: error at the field, in plain text” (no error at the field)
 *   E  (04.11.) sourceError() no longer shows the details → red: the same
 *      check („Technische Details“ missing)
 *   F  (04.11.) discardToasts() removed in render() → red: the same check
 *      (toast „Verbindung steht“ stays standing in the next step)
 *   G  (04.11.) in POST /settings the exception for the first key also switched off
 *      in the setup → red: the same check (password question,
 *      „Klartext statt Rohtext“ times out)
 *   H  (measured) DKK removed from CURRENCIES in currencies.js → red: “empty collection: wizard, text and
 *      headings” (one currency list, CHF first)
 *   I  (measured) in i18n.js loadLang() loads only the areas known when it started → red: the same check
 *      (the wizard stays English for a German account in an English browser)
 *
 * Global values are an administrator step: the currency step asks once for the code, its window
 * (requireAdminStepUp) then covers the key of the next step.
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');

const AXE = require('axe-core').source;
const KEY = ['rebrickable_api_key', 'einrichtung_erledigt'];

test('setup wizard only above an empty collection', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `einr_${process.pid}`,
    holding: async db => {
      await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
    },
    // The fetch at Rebrickable runs in the server; here its response is fixed. The German rest of the
    // dictionary comes late, so the setup part registers its texts while the account's language loads.
    intercept: [
      { pattern: '*locale-de-*', contains: 'locale-de-', delay: 1500 },
      {
        pattern: '*test-source*',
        contains: 'test-source',
        response: {
          success: false,
          code: 'source_unreachable',
          error: 'Rebrickable ist nicht erreichbar. Bitte die Internetverbindung des Servers prüfen.',
          details: 'getaddrinfo ENOTFOUND rebrickable.com',
        },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, uid, settle, furtherCodes } = app;
  const open = `document.getElementById('setup-modal').classList.contains('open')`;

  await t.test('empty collection: wizard, text and headings', async () => {
    await until(open, 'Assistent');
    // First the currency, then the sources; in the account's language, also in an English browser.
    await until(
      `/Währung/.test(document.querySelector('#setup-modal .wiz-step.active')?.textContent || '')`,
      'Währungsschritt auf Deutsch',
      50,
    );
    // The wizard's picker is the same list as the server's, CHF first (set-suggest checks the others).
    const server = [...buildAndRequire()('src/contract/currencies.js').CURRENCY_LIST];
    assert.deepEqual(
      await b.evaluate(`[...document.getElementById('wiz-currency').options].map(o => o.value)`),
      server,
      'one currency list, CHF first',
    );
    await b.evaluate(`document.getElementById('wiz-next').click(); true`);
    await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'Step-up dialog');
    await b.evaluate(`document.getElementById('su-code').value = ${JSON.stringify(furtherCodes[0])};
      document.getElementById('su-confirm').click(); true`);
    await until(
      `/Rebrickable/.test(document.querySelector('#setup-modal .wiz-step.active')?.textContent || '')`,
      'Quellen',
    );
    const text = await b.evaluate(`document.querySelector('#setup-modal .wiz-step.active')?.textContent || ''`);
    assert.doesNotMatch(text, /bleibt die Sammlung leer/);
    const findings = await b.evaluate(`(async () => { if (!window.axe) (0, eval)(${JSON.stringify(AXE)});
      const r = await axe.run(document, { runOnly: ['heading-order'] }); return r.violations.flatMap(v => v.nodes.map(n => v.id + ' ' + n.target.join(' '))); })()`);
    assert.deepEqual(findings, []);
    // Whether axe reports heading-order depends on which heading stands before it on
    // the page (above 12 sets: h1, in the empty state: h2). The title of the
    // dialog is not a heading; its steps therefore begin at h2.
    const layers = await b.evaluate(
      `[...document.querySelectorAll('#setup-modal h1, #setup-modal h2, #setup-modal h3, #setup-modal h4')].map(h => +h.tagName[1])`,
    );
    assert.ok(layers.length >= 3, `Testdaten: ${layers}`);
    assert.ok(
      layers[0] === 2 &&
        layers.every((/** @type {number} */ e, /** @type {number} */ i) => i === 0 || e <= layers[i - 1] + 1),
      `headings in the wizard: ${layers}`,
    );
  });

  await t.test('check key: error at the field, in plain text', async () => {
    const check = `document.querySelector('#setup-modal .wiz-step.active [data-click="setupSource"]').click(); true`;
    const state = `({ error: document.getElementById('wiz-error-rebrickable').textContent, invalid: document.getElementById('wiz-rb').getAttribute('aria-invalid'),
      focused: document.activeElement?.id, chars: document.getElementById('wiz-status-rebrickable').className,
      toasts: [...document.querySelectorAll('#toasts .toast.error')].map(x => x.textContent) })`;
    await b.evaluate(check);
    await until(`document.getElementById('wiz-error-rebrickable').textContent !== ''`, 'Fehler am leeren Feld', 50);
    const empty = await b.evaluate(state);
    assert.match(empty.error, /Schlüssel eintragen/);
    assert.deepEqual([empty.invalid, empty.focused, empty.toasts], ['true', 'wiz-rb', []]);
    await b.evaluate(`document.getElementById('wiz-rb').value = 'probe-schluessel'; true`);
    await b.evaluate(check);
    await until(
      `/nicht erreichbar/.test(document.getElementById('wiz-error-rebrickable').textContent)`,
      'Klartext statt Rohtext',
      100,
    );
    const row = await b.evaluate(state);
    assert.ok(
      await db.get("SELECT 1 FROM global_settings WHERE key = 'rebrickable_api_key'"),
      'during setup the wizard saves the first key without a password prompt',
    );
    assert.match(row.error, /Technische Details/, 'the technical cause is shown alongside, expandable');
    assert.match(row.chars, /missing/, '✗ next to the title');
    assert.deepEqual(row.toasts, []);
    await b.evaluate(
      `document.getElementById('toasts').append(Object.assign(document.createElement('div'), { className: 'toast success', textContent: 'Verbindung steht' })); document.getElementById('wiz-next').click(); true`,
    );
    assert.equal(
      await b.evaluate(`document.querySelectorAll('#toasts .toast').length`),
      0,
      'messages do not stay across the step change',
    );
    await b.evaluate(`document.getElementById('wiz-back').click(); true`);
    // The wizard has stored the sample key; the banner below needs it missing.
    await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
  });

  await t.test('filled collection: no wizard, but the banner', async () => {
    await b.evaluate(`document.querySelector('#setup-modal [data-click="setupLater"]').click(); true`);
    await holdsSet(db, uid, '10294-1', 1, { price: 100 });
    await b.tab('Page.reload');
    await until(
      `(() => { const g = document.getElementById('gallery'); return !!g && g.querySelectorAll('[data-click="openModal"], .card, .scard').length > 0; })()`,
      'Sammlung mit Set',
      300,
    );
    await settle();
    assert.equal(await b.evaluate(open), false, 'wizard above the filled collection');
    assert.equal(await b.evaluate(`document.getElementById('rb-hint').hidden`), false, 'hint band is missing');
  });
});
