/**
 * The set CSV import (views/data/set-csv-import.js) over its event stream, in jsdom with a stand-in
 * EventSource: the dialog names the set being processed, a minimized import reports its end as a
 * toast, an import the server breaks off says why, a refused check or start is shown, the old server's
 * preview without details still counts new and existing rows, and a refused undo is reported.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   C  in csvApplyOverlayStatus() the `status === 'error'` branch removed → red: “an import the server
 *      breaks off says why”
 *   D  in startSetCsvImport() `if (!preflight.success)` removed → red: “a refused check or start is shown”
 *
 * Counter-checks (19.12.2026, intended):
 *   A  in startSetCsvImport() the stream's event handler not wired (always polling) → red: “the stream
 *      names the set being processed …”
 *   B  in finishCsvImport() the toast also suppressed when minimized → red: same test
 *   E  the preview fallback (`preflight.preview ?? …`) removed → red: “an old server's check …”
 *   F  undoSetCsvImport() without showError → red: “a refused undo is reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {import('../helpers/ui').UiWindow} w */
function fakeStreams(w) {
  /** @type {{ url: string, closed: boolean, send: (e: unknown) => void }[]} */
  const opened = [];
  w.EventSource = class {
    /** @type {((m: { data: string }) => void) | null} */
    onmessage = null;
    constructor(/** @type {string} */ url) {
      this.url = url;
      this.closed = false;
      opened.push(this);
    }
    close() {
      this.closed = true;
    }
    send(/** @type {unknown} */ event) {
      this.onmessage?.({ data: JSON.stringify(event) });
    }
  };
  return opened;
}

/** @param {import('../helpers/ui').UiWindow} w @param {import('../helpers/ui').UiDocument} d */
function chooseFile(w, d) {
  const field = d.getElementById('csv-file');
  Object.defineProperty(field, 'files', { configurable: true, value: [new w.File(['Set Number\n'], 'sets.csv')] });
  field.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const PREVIEW = {
  success: true,
  total: 3,
  started: false,
  existing: 1,
  existing_numbers: ['10305-1'],
  preview: { new_rows: 2, increased_rows: 1, errors: /** @type {unknown[]} */ ([]) },
};
const running = (/** @type {object} */ o) => ({
  success: true,
  status: 'running',
  total: 3,
  done: 1,
  current: '10305-1',
  ok: 1,
  warn: 0,
  err: 0,
  results: [{ row: 2, set_number: '10200-1', success: true, action: 'added', quantity: 1 }],
  ...o,
});
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {Record<string, unknown>} answers */
async function start(answers) {
  /** @type {ReturnType<typeof fakeStreams>} */
  let streams = [];
  const o = await openUi(
    {
      '/v2/sets/import/csv': (/** @type {string} */ u) =>
        u.includes('check=1')
          ? PREVIEW
          : { success: true, total: 3, started: true, skipped_hint: '1 Zeile übersprungen' },
      ...answers,
    },
    { before: w => (streams = fakeStreams(w)) },
  );
  chooseFile(o.w, o.d);
  return { ...o, streams: () => streams.filter(x => x.url.includes('/import/csv/stream')) };
}

test('the stream names the set being processed; a minimized import reports its end', async () => {
  const o = await start({});
  try {
    assert.ok(await waitFor(() => o.d.getElementById('csv-preview-modal').classList.contains('open')));
    o.d.getElementById('csvp-start').click();
    assert.ok(await waitFor(() => o.streams().length >= 1), 'no stream');
    assert.ok(await waitFor(() => toasts(o.d).includes('1 Zeile übersprungen')), 'the skipped rows are named');
    // The header bar listens on a stream of its own; both get every event, as from the server.
    const s = {
      send: (/** @type {unknown} */ e) => {
        for (const x of o.streams()) x.send(e);
      },
    };
    s.send(running({}));
    assert.match(o.d.getElementById('prog-set-name').textContent, /Wird verarbeitet: 10305-1 \(1\/3\)/);
    assert.equal(o.d.querySelectorAll('#csv-log .csv-log-line').length, 1);
    o.d.querySelector('#progress-overlay [data-click="hideProgress"]').click();
    s.send(
      running({
        status: 'done',
        done: 3,
        current: null,
        err: 1,
        results: [
          { row: 2, set_number: '10200-1', success: true, action: 'added', quantity: 1 },
          { row: 3, set_number: 'x', success: false, error: null },
        ],
      }),
    );
    assert.ok(
      o.streams().every(x => x.closed),
      'the streams are closed at the end',
    );
    assert.ok(await waitFor(() => /Import: /.test(toasts(o.d))), toasts(o.d));
    assert.ok(o.d.querySelector('#toasts .toast.error'), 'an import with errors reports in red');
  } finally {
    o.w.close();
  }
});

test('an import the server breaks off says why', async () => {
  const o = await start({});
  try {
    assert.ok(await waitFor(() => o.d.getElementById('csv-preview-modal').classList.contains('open')));
    o.d.getElementById('csvp-start').click();
    assert.ok(await waitFor(() => o.streams().length >= 1), 'no stream');
    for (const x of o.streams()) x.send(running({ status: 'error', error: 'Datei zu gross', done: 1 }));
    assert.ok(await waitFor(() => toasts(o.d).includes('Datei zu gross')), toasts(o.d));
    assert.equal(o.d.getElementById('progress-overlay').classList.contains('open'), false);
  } finally {
    o.w.close();
  }
});

test('a refused check or start is shown', async () => {
  for (const check of [true, false]) {
    const o = await start({
      '/v2/sets/import/csv': (/** @type {string} */ u) =>
        u.includes('check=1') === check
          ? { $status: 400, success: false, error: 'CSV unlesbar', code: 'csv_invalid' }
          : PREVIEW,
    });
    try {
      if (!check) {
        assert.ok(await waitFor(() => o.d.getElementById('csv-preview-modal').classList.contains('open')));
        o.d.getElementById('csvp-start').click();
      }
      assert.ok(await waitFor(() => toasts(o.d).includes('CSV unlesbar')), `check ${check}`);
      assert.equal(o.d.getElementById('progress-overlay').classList.contains('open'), false);
    } finally {
      o.w.close();
    }
  }
});

test("an old server's check without details still counts new and existing rows", async () => {
  const { preview: _, ...old } = PREVIEW;
  const o = await start({ '/v2/sets/import/csv': { ...old, total: 5, existing: 2 } });
  try {
    assert.ok(await waitFor(() => o.d.getElementById('csv-preview-modal').classList.contains('open')));
    const items = [...o.d.querySelectorAll('#csvp-summary li')].map(li => li.textContent.trim());
    assert.equal(items[0], '3 neue Sets');
    o.d.getElementById('csvp-cancel').click();
  } finally {
    o.w.close();
  }
});

test('a refused undo is reported', async () => {
  const o = await openUi({
    '/v2/sets/import/csv/status': running({
      status: 'done',
      done: 3,
      current: null,
      finished_at: new Date().toISOString(),
    }),
    '/v2/sets/import/csv/undo': { $status: 409, success: false, error: 'Schon geändert', code: 'conflict' },
  });
  try {
    const button = o.d.getElementById('last-import');
    assert.ok(await waitFor(() => !button.hidden), 'entry visible');
    button.click();
    const undo = o.d.getElementById('btn-undo-import');
    assert.ok(await waitFor(() => !undo.hidden));
    undo.click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Schon geändert')));
  } finally {
    o.w.close();
  }
});
