/**
 * The set CSV import in the UI, including its accessibility, real bundle in jsdom, server responses as from
 * csv-import-check-db.test.js:
 *   - Before anything is written, a preview names new sets, more copies and the lines with errors;
 *     “cancel” starts nothing.
 *   - As long as the job waits, the dialog says “Waiting …” instead of 0 %.
 *   - The result names the line, marks errors and unknown items by colour, icon and a spoken prefix
 *     and counts the lines read; an entry without set number and line is missing.
 *   - The progress is a dialog: focus inside, status line as live region,
 *     bar as progressbar, minimize with a name.
 *   - After reloading an entry in the import menu leads to the result.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  (17.12.2026) in startSetCsvImport the confirmCsvPreview() call removed → red: “the preview
 *      names what would be written …” (second request without check)
 *   B  in csvApplyOverlayStatus the waiting text removed → red: “result list with rows, colors and read rows” (no “Wartet”)
 *   C  logRow without the line number (wo = set_number) → red:
 *      “result list with rows, colors and read rows”
 *   D  role="status" removed from #prog-footer → red: “result list with rows, colors and read rows”
 *   E  rememberLastImport() not called in importBarCheckOnLoad → red: “after
 *      reloading” (entry stays hidden)
 *   F  csvPollLoop again with api() instead of apiData() → red: “result list with rows, colors and read rows” (api() overwrites `status` with 200, the completion never comes)
 *   G  csv.import_message removed from de.js → red: “result list with rows, colors and read rows”
 *      (the message shows the raw key; 08.11.2026)
 *   H  (16.11.2026) showImportCompletion() without hiding “minimize” → red: “result list with rows, colors and read rows” (after completion still “minimize”)
 *   I  (30.11.2026) the result drawn without setting `btn-failed-rows` hidden (components/import-dialog.js) → red: “result list with rows, colors and read rows”
 *      (no „Fehler als CSV“)
 *   J  (07.12.2026) showImportCompletion() moving focus only away from „minimize“ → red: “focus on
 *      cancel at the end” (focus on <body>)
 *   K  (12.12.2026) csvLogLine without icon and hidden prefix (text only, as before) → red: “result
 *      list with rows, colors and read rows”
 *   L  (12.12.2026) „Fehler als CSV“ back to data-ico="export" → red: the same check (upload icon)
 *
 * Counter-checks (17.12.2026, intended):
 *   M  finishCsvImport() toasting while the dialog is open → red: “result list with rows, colors and
 *      read rows” (a toast duplicates the dialog)
 *   N  showImportCompletion() without setHtml(prog-title-icon) → red: the same check (turning arrows
 *      in the title of a finished import)
 *   O  showImportSummary() not called → red: the same check (no summary above the list, no undo)
 *   P  undoSetCsvImport() without the POST → red: “undo asks, then takes the run back”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const RESULTS = [
  { row: 2, set_number: '10200-1', success: true, action: 'added', quantity: 1 },
  { row: 4, set_number: 'abc', success: false, error: 'Das ist keine Setnummer' },
  {
    ...{ row: 5, set_number: '10312-1', success: false, code: 'csv_quantity_invalid', error: 'Anzahl «x» ungültig' },
    source: { quantity: 'x', purchase_price: '49.9', condition: 'U', acquired_at: '2024-01-15' },
  },
  { row: 6, set_number: '99999-1', success: true, action: 'added', quantity: 1, catalog_pending: true },
  { row: 7, set_number: '', success: false, code: 'csv_no_set_number', error: 'keine Setnummer' },
  { success: true, action: 'updated' },
];
const DONE = {
  success: true,
  status: 'done',
  total: 8,
  done: 8,
  current: /** @type {null} */ (null),
  ok: 1,
  warn: 1,
  err: 3,
  results: RESULTS,
  finished_at: new Date().toISOString(),
};

/** The preview's main button, once it is there. @param {import('../helpers/ui').UiDocument} d */
async function startFromPreview(d) {
  assert.ok(await waitFor(() => d.getElementById('csv-preview-modal').classList.contains('open')), 'Preview');
  d.getElementById('csvp-start').click();
}

/** Choose a file as the browser would.
 * @param {import('../helpers/ui').UiWindow} w @param {import('../helpers/ui').UiDocument} d */
function chooseFile(w, d) {
  const field = d.getElementById('csv-file');
  Object.defineProperty(field, 'files', {
    configurable: true,
    value: [new w.File(['Set Number,Quantity\n'], 'import.csv')],
  });
  field.dispatchEvent(new w.Event('change', { bubbles: true }));
}

const PREVIEW = {
  success: true,
  total: 6,
  started: false,
  existing: 1,
  existing_numbers: ['10305-1'],
  preview: {
    new_rows: 3,
    increased_rows: 1,
    errors: [{ row: 5, set_number: '10312-1', code: 'csv_quantity_invalid', error: 'Anzahl «x» ungültig' }],
  },
  skipped_rows: [7],
};

test('the preview names what would be written, cancel starts nothing', async () => {
  /** @type {(string | null)[]} */
  const posts = [];
  const { w, d, settle } = await openUi({
    '/v2/sets/import/csv': (/** @type {string | URL} */ u) => {
      posts.push(new URL(u, 'http://x').searchParams.get('check'));
      return PREVIEW;
    },
  });
  try {
    chooseFile(w, d);
    const modal = d.getElementById('csv-preview-modal');
    assert.ok(await waitFor(() => modal.classList.contains('open')), 'Preview appears');
    assert.deepEqual(
      [...d.querySelectorAll('#csvp-summary li')].map(li => li.textContent.trim()),
      ['3 neue Sets', '1 weiteres Exemplar eines Sets, das schon da ist', '2 Zeilen mit Fehlern'],
    );
    assert.deepEqual(
      [...d.querySelectorAll('#csvp-errors li')].map(li => li.textContent.trim()),
      ['Zeile 5 · 10312-1: Anzahl «x» ungültig', 'Zeile 7 · nicht lesbar'],
    );
    assert.equal(d.getElementById('csvp-start').textContent, '4 Zeilen importieren');
    d.getElementById('csvp-cancel').click();
    await settle();
    assert.deepEqual(posts, ['1'], 'only the check ran');
    assert.ok(!modal.classList.contains('open'));
    assert.ok(!d.getElementById('progress-overlay').classList.contains('open'));
  } finally {
    w.close();
  }
});

test('result list with rows, colors and read rows', async () => {
  let fetches = 0,
    started = false;
  const { w, d } = await openUi({
    '/v2/sets/import/csv': (/** @type {string} */ u) => {
      if (u.includes('check=1')) return PREVIEW;
      started = true;
      return { success: true, total: 8, started: true };
    },
    // Before the start nothing runs; afterwards first a waiting job, then the result.
    '/v2/sets/import/csv/status': () =>
      !started
        ? { success: false, code: 'no_import_running' }
        : ++fetches < 2
          ? {
              success: true,
              status: 'running',
              total: 8,
              done: 0,
              current: /** @type {null} */ (null),
              ok: 0,
              warn: 0,
              err: 0,
              results: /** @type {unknown[]} */ ([]),
            }
          : DONE,
  });
  try {
    chooseFile(w, d);
    await startFromPreview(d);
    const ovl = d.getElementById('progress-overlay');
    assert.ok(await waitFor(() => ovl.classList.contains('open')), 'Progress open');
    assert.equal(ovl.getAttribute('role'), 'dialog');
    assert.equal(ovl.getAttribute('aria-modal'), 'true');
    await tick(20);
    assert.ok(ovl.contains(d.activeElement), `Focus is on ${d.activeElement?.outerHTML?.slice(0, 60)}`);
    assert.equal(d.getElementById('prog-footer').getAttribute('role'), 'status');
    assert.equal(d.getElementById('prog-bar-wrap').getAttribute('role'), 'progressbar');
    assert.equal(ovl.querySelector('[data-click="hideProgress"]').getAttribute('aria-label'), 'Minimieren');
    assert.ok(await waitFor(() => /Wartet/.test(d.getElementById('prog-set-name').textContent), 2500), 'Wartetext');

    assert.ok(await waitFor(() => d.querySelectorAll('#csv-log .csv-log-line').length >= 5, 5000), 'Result there');
    // Colour, icon and spoken prefix: without colour the kind still shows (WCAG 1.4.1).
    const lines = [...d.querySelectorAll('#csv-log .csv-log-line')].map(
      row =>
        `${row.className.replace('csv-log-line ', '')}|${row.querySelector('use')?.getAttribute('href')}|${row.textContent}`,
    );
    assert.deepEqual(lines, [
      'ok|#i-ok|Erfolg: Zeile 2 · 10200-1: hinzugefügt',
      'er|#i-error|Fehler: Zeile 4 · abc: Das ist keine Setnummer',
      'er|#i-error|Fehler: Zeile 5 · 10312-1: Anzahl «x» ungültig',
      'warn|#i-warning|Hinweis: Zeile 6 · 99999-1: hinzugefügt — nicht im Katalog',
      'er|#i-error|Fehler: Zeile 7: keine Setnummer',
    ]);
    assert.match(d.getElementById('prog-footer').textContent, /8 Zeilen gelesen · 1 ok, 1 Warnung, 3 Fehler/);
    assert.equal(d.querySelector('#toasts .toast'), null, 'a toast duplicates the dialog');
    assert.equal(
      d.getElementById('csv-summary').textContent.replace(/\s+/g, ' ').trim(),
      '1 übernommen · 1 Warnung · 3 Fehler',
    );
    assert.equal(d.querySelector('#prog-title-icon use')?.getAttribute('href'), '#i-ok', 'still turning arrows');
    assert.equal(d.getElementById('btn-undo-import').hidden, false, 'no «Import rückgängig»');
    assert.equal(d.getElementById('csv-log').getAttribute('role'), 'list');
    assert.equal(d.getElementById('prog-bar-wrap').getAttribute('aria-valuenow'), '100');
    assert.equal(ovl.querySelector('.prog-minimize').hidden, true, 'still „Minimieren“ after completion');
    assert.equal(d.getElementById('btn-close-import').hidden, false, 'no „Schliessen“');
    // The failed rows as a file to fix and read in again.
    const failed = d.getElementById('btn-failed-rows');
    assert.equal(failed.hidden, false, 'no „Fehler als CSV“');
    assert.equal(
      failed.querySelector('use')?.getAttribute('href'),
      '#i-import',
      '„Fehler als CSV“ without download icon',
    );
    /** @type {Blob[]} */
    const files = [];
    w.URL.createObjectURL = (/** @type {Blob} */ blob) => {
      files.push(blob);
      return 'blob:x';
    };
    w.URL.revokeObjectURL = () => {};
    failed.click();
    assert.equal(files.length, 1, 'no file offered');
    assert.deepEqual((await files[0].text()).trim().split('\n'), [
      '"set_number","quantity","purchase_price","condition","acquired_at","missing_parts","row","error"',
      '"abc","","","","","","4","Das ist keine Setnummer"',
      '"10312-1","x","49.9","U","2024-01-15","","5","Anzahl «x» ungültig"',
      '"","","","","","","7","keine Setnummer"',
    ]);
  } finally {
    w.close();
  }
});

test('focus on cancel at the end stays in the dialog', async () => {
  let fetches = 0,
    started = false;
  const { w, d } = await openUi({
    '/v2/sets/import/csv': (/** @type {string} */ u) => {
      if (u.includes('check=1')) return PREVIEW;
      started = true;
      return { success: true, total: 8, started: true };
    },
    '/v2/sets/import/csv/status': () =>
      !started
        ? { success: false, code: 'no_import_running' }
        : ++fetches < 3
          ? {
              success: true,
              status: 'running',
              total: 8,
              done: 1,
              current: /** @type {null} */ (null),
              ok: 1,
              warn: 0,
              err: 0,
              results: /** @type {unknown[]} */ ([]),
            }
          : DONE,
  });
  try {
    chooseFile(w, d);
    await startFromPreview(d);
    const cancel = d.getElementById('btn-cancel-import');
    assert.ok(await waitFor(() => cancel.hidden === false), 'Cancel visible while running');
    cancel.focus();
    assert.equal(d.activeElement, cancel);
    assert.ok(await waitFor(() => !d.getElementById('btn-close-import').hidden, 5000), 'Finished');
    const ovl = d.getElementById('progress-overlay');
    assert.ok(ovl.contains(d.activeElement), `Focus is on ${d.activeElement?.outerHTML?.slice(0, 60)}`);
    assert.equal(d.activeElement.id, 'btn-close-import');
  } finally {
    w.close();
  }
});

test('after reloading: the last import in the menu', async () => {
  const { w, d } = await openUi({ '/v2/sets/import/csv/status': DONE });
  try {
    const button = d.getElementById('last-import');
    assert.ok(await waitFor(() => !button.hidden), 'Entry visible');
    assert.match(button.textContent, /Letzter Import: 1 ok, 1 Warnung, 3 Fehler — ansehen/);
    button.click();
    assert.ok(await waitFor(() => d.getElementById('progress-overlay').classList.contains('open')));
    assert.ok(d.getElementById('csv-log').textContent.includes('abc'), 'Result list contains abc');
  } finally {
    w.close();
  }
});

test('an old import stays out of the menu', async () => {
  const previous = { ...DONE, finished_at: new Date(Date.now() - 25 * 3600_000).toISOString() };
  const { w, d, settle } = await openUi({ '/v2/sets/import/csv/status': previous });
  try {
    await settle();
    assert.equal(d.getElementById('last-import').hidden, true);
  } finally {
    w.close();
  }
});

test('undo asks, then takes the run back', async () => {
  /** @type {number[]} */
  const undo = [];
  const { w, d } = await openUi({
    '/v2/sets/import/csv/status': DONE,
    '/v2/sets/import/csv/undo': () => {
      undo.push(1);
      return { success: true, sets_removed: 2, sets_reduced: 1 };
    },
  });
  try {
    const button = d.getElementById('last-import');
    assert.ok(await waitFor(() => !button.hidden), 'Entry visible');
    button.click();
    const again = d.getElementById('btn-undo-import');
    assert.ok(await waitFor(() => !again.hidden), 'no «Import rückgängig» on the last import');
    again.click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.deepEqual(undo, [], 'took back before asking');
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => undo.length === 1), 'no undo request');
    assert.ok(
      await waitFor(() => /Papierkorb: 2, Anzahl zurückgesetzt: 1/.test(d.getElementById('toasts').textContent)),
      'no message',
    );
  } finally {
    w.close();
  }
});
