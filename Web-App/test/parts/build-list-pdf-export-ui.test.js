/**
 * The build list as a PDF (public/js/views/partslist/build-list-export.js) on the real bundle in jsdom:
 * the job is started, its progress comes over the event stream or, without one, by polling, and the
 * finished file is downloaded; every way it can fail ends in a message and a usable button.
 *
 * Counter-checks (measured 12.12.2026, each alone, reverted afterwards):
 *   A  in pdfJobDone() the `status === 'done'` branch removed → red: “the stream reports the countdown, then the
 *      file is downloaded” and “a download the server refuses is named, not saved” (no download)
 *   B  in pollPdfStatus() the `if (!r.ok)` early end removed → red: “a status the server cannot deliver ends
 *      the waiting at once”
 *   C  the `if (!dlResp.ok)` check removed → red: “a download the server refuses is named, not saved”
 *   D  free() removed from the finally block → red: “the label comes back” and “the button is usable again”
 *   E  errorMessage() (generic/api.js) with the old unanchored pattern → red: “a download the server refuses
 *      is named, not saved” (“Download failed” read as “no connection”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

const PART = {
  part_number: '3001',
  part_name: 'Brick 2 x 4',
  color_id: 4,
  color_name: 'Red',
  color_hex: 'C91A09',
  quantity: 6,
};
const STATE = {
  success: true,
  status: 'running',
  error: /** @type {null} */ (null),
  etaSeconds: /** @type {null} */ (null),
  missingImages: /** @type {null} */ (null),
};

/** An opened stand-in stream. @typedef {{ url: string, closed: boolean, send: (event: unknown) => void }} FakeStream */

/** A stand-in for EventSource: the test sends the events. @param {import('../helpers/ui').UiWindow} w */
function fakeStreams(w) {
  /** @type {FakeStream[]} */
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

/**
 * A build list with one part, its PDF button and what left the page.
 * @param {Record<string, unknown>} answers @param {{ streams?: boolean }} [o]
 */
async function buildList(answers, o = {}) {
  /** @type {FakeStream[]} */
  let opened = [];
  const ui = await openUi(
    {
      '/v2/sets/10294-1/parts-list': { success: true, parts: [PART] },
      '/v2/sets/10294-1/minifigs-list': { success: true, figs: [] },
      '/v2/sets/info/10294-1': { success: true, name: 'Titanic', in_catalog: true },
      '/v2/parts/bl-color-map': { success: true, map: { 4: 5 } },
      '/v2/sets/partslist-pdf': { success: true, jobId: 'job-1' },
      ...answers,
    },
    {
      language: 'en',
      before: w => {
        if (o.streams) opened = fakeStreams(w);
      },
    },
  );
  const { w, d } = ui;
  // The mock's responses carry no blob(); the download needs one.
  const fetch = w.fetch;
  w.fetch = async (/** @type {string} */ url, /** @type {import('../helpers/ui').UiRequest} */ init) =>
    Object.assign(await fetch(url, init), { blob: async () => new w.Blob(['%PDF']) });
  /** @type {string[]} */
  const saved = [];
  w.URL.createObjectURL = () => 'blob:test/1';
  w.URL.revokeObjectURL = () => {};
  const click = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () {
    if (this.download) saved.push(this.download);
    else click.call(this);
  };
  await switchTab(w, 'partslist');
  d.getElementById('pl-setnr').value = '10294';
  d.querySelector('[data-click="plAddSet"]').click();
  await waitFor(() => d.querySelector('#pl-sets .pl-chip-name')?.textContent.trim(), 3000);
  d.getElementById('btn-pl-gen').click();
  assert.ok(await waitFor(() => d.querySelector('.pl-have-input'), 3000), 'list created');
  const button = d.getElementById('btn-pl-pdf');
  const toasts = () => [...d.querySelectorAll('#toasts .toast')].map(t => t.textContent.trim());
  return { ...ui, button, saved, toasts, streams: () => opened };
}

test('the stream reports the countdown, then the file is downloaded', async () => {
  const ui = await buildList({}, { streams: true });
  try {
    const label = ui.button.textContent;
    ui.button.click();
    assert.ok(await waitFor(() => ui.streams().length === 1), 'no stream opened');
    const [s] = ui.streams();
    assert.match(s.url, /\/api\/v2\/sets\/partslist-pdf\/stream\/job-1$/);
    const start = ui.calls.find(c => c.method === 'POST' && c.url.endsWith('/v2/sets/partslist-pdf'));
    assert.ok(start);
    assert.equal(JSON.parse(start.body).parts[0].bl_part_number, '3001', 'the BrickLink number falls back');
    assert.ok(ui.button.disabled, 'the button is busy while the job runs');
    s.send({ ...STATE, etaSeconds: 3 });
    assert.match(ui.button.textContent, /~3s left/);
    s.send({ ...STATE, status: 'done' });
    assert.ok(await waitFor(() => ui.saved.length === 1), 'no download');
    assert.deepEqual(ui.saved, ['parts-list.pdf']);
    assert.ok(s.closed, 'the stream is closed once the job is done');
    assert.ok(ui.calls.some(c => c.url.endsWith('/v2/sets/partslist-pdf/download/job-1')));
    assert.ok(await waitFor(() => ui.toasts().includes('PDF created')), ui.toasts().join(' | '));
    assert.equal(ui.button.textContent, label, 'the label comes back');
    assert.equal(ui.button.disabled, false);
  } finally {
    ui.w.close();
  }
});

test('an error event of the stream is shown with the server’s text', async () => {
  const ui = await buildList({}, { streams: true });
  try {
    ui.button.click();
    assert.ok(await waitFor(() => ui.streams().length === 1), 'no stream opened');
    ui.streams()[0].send({ ...STATE, status: 'error', error: 'image server gone' });
    assert.ok(
      await waitFor(() => ui.toasts().some(t => t === 'PDF not created: image server gone')),
      ui.toasts().join(' | '),
    );
    assert.deepEqual(ui.saved, [], 'nothing is downloaded');
  } finally {
    ui.w.close();
  }
});

test('polling without a stream: the server’s error ends the waiting with its text', async () => {
  let polls = 0;
  const ui = await buildList({
    '/v2/sets/partslist-pdf/status/job-1': () =>
      ++polls === 1 ? { ...STATE, etaSeconds: 9 } : { ...STATE, status: 'error', error: 'no images' },
  });
  try {
    ui.button.click();
    assert.ok(await waitFor(() => /~9s left/.test(ui.button.textContent), 4000), ui.button.textContent);
    assert.ok(await waitFor(() => ui.toasts().includes('PDF not created: no images'), 6000), ui.toasts().join(' | '));
    assert.equal(polls, 2);
    assert.equal(ui.button.disabled, false, 'the button is usable again');
    assert.deepEqual(ui.saved, []);
  } finally {
    ui.w.close();
  }
});

test('a status the server cannot deliver ends the waiting at once', async () => {
  let polls = 0;
  const ui = await buildList({
    '/v2/sets/partslist-pdf/status/job-1': () => {
      polls++;
      return { $status: 404, success: false, error: 'unknown job', code: 'not_found' };
    },
  });
  try {
    ui.button.click();
    assert.ok(
      await waitFor(() => ui.toasts().includes('PDF not created: PDF error on the server'), 4000),
      ui.toasts().join(' | '),
    );
    assert.equal(polls, 1, 'no further polling after an error status');
  } finally {
    ui.w.close();
  }
});

test('a download the server refuses is named, not saved', async () => {
  const ui = await buildList(
    { '/v2/sets/partslist-pdf/download/job-1': { $status: 410, success: false, error: 'gone', code: 'gone' } },
    { streams: true },
  );
  try {
    ui.button.click();
    assert.ok(await waitFor(() => ui.streams().length === 1), 'no stream opened');
    ui.streams()[0].send({ ...STATE, status: 'done' });
    assert.ok(
      await waitFor(() => ui.toasts().some(t => t.startsWith('PDF not created: Download failed'))),
      ui.toasts().join(' | '),
    );
    assert.deepEqual(ui.saved, []);
  } finally {
    ui.w.close();
  }
});
