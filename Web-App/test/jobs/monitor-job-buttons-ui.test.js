/**
 * The monitor's job buttons and the Brickset queue (views/admin/admin.js) in jsdom: the price run's
 * progress and last result, each background action refused and accepted, the catalog images naming
 * what was already there, and the queue panel with its entries, retry and removal.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  showJobProgress() without the current set → red: “the price run shows its progress …”
 *   B  showLastJobRun() without the duration → red: same test
 *
 * Counter-checks (19.12.2026, intended):
 *   C  queueCatalogImages() always uses the plain text → red: “background actions …”
 *   D  the else branch of triggerCsvSync() without showError → red: same test
 *   E  loadBricksetQueue() without the empty state → red: “the Brickset queue …”
 *   F  retryBricksetQueueEntry() reports success on a refusal → red: same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const JOB = (/** @type {object} */ o) => ({
  success: true,
  job: {
    running: false,
    last_run: /** @type {null} */ (null),
    next_run: /** @type {null} */ (null),
    last_errors: 0,
    log: /** @type {unknown[]} */ ([]),
    ...o,
  },
  rate_limit: { count: 0, limit: 0, remaining: 0 },
});
const NO = { $status: 503, success: false, error: 'Dienst beschäftigt', code: 'busy' };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {import('../helpers/ui').Ui} o @param {string} action @param {string} [arg] */
function press(o, action, arg) {
  const b = o.d.createElement('button');
  b.dataset.click = action;
  b.dataset.self = '1';
  if (arg) b.dataset.arg = arg;
  b.innerHTML = '<span>x</span>';
  o.d.getElementById('tab-monitor').append(b);
  b.click();
  return b;
}

test('the price run shows its progress, then its last result', async () => {
  let running = true;
  const o = await openUi({
    '/v2/admin/job-status': () =>
      running
        ? JOB({ running: true, progress: { current: 3, total: 12, set: '10294-1' } })
        : JOB({
            last_run: '2026-12-18T10:00:00Z',
            next_run: '2026-12-19T10:00:00Z',
            last_errors: 2,
            last_updated: 7,
            last_duration: 125000,
          }),
  });
  try {
    await switchTab(o.w, 'monitor');
    assert.ok(await waitFor(() => /Aktuell: 10294-1/.test(o.d.getElementById('job-status-detail').textContent), 4000));
    assert.equal(o.d.getElementById('job-prog-txt').textContent, '3/12');
    assert.equal(o.d.getElementById('job-dot').dataset.state, 'running');
    running = false;
    await switchTab(o.w, 'gallery');
    await switchTab(o.w, 'monitor');
    assert.ok(
      await waitFor(() => /2 min 5 s/.test(o.d.getElementById('job-status-detail').textContent), 4000),
      o.d.getElementById('job-status-detail').textContent,
    );
    assert.equal(o.d.getElementById('job-dot').dataset.state, 'warn');
    assert.match(o.d.getElementById('job-status-detail').textContent, /7 .*2 Fehler/);
  } finally {
    o.w.close();
  }
});

test('background actions: each refusal is shown, each start confirmed', async () => {
  let refuse = true;
  const answer = (/** @type {object} */ ok) => () => (refuse ? NO : ok);
  const o = await openUi({
    '/v2/admin/trigger-csv-sync': answer({ success: true }),
    '/v2/admin/catalog-images': answer({
      success: true,
      pending: 40,
      skipped: 1200,
      discarded: 3,
      duration_minutes: 9,
    }),
    '/v2/admin/redownload-missing-images': answer({ success: true }),
    '/v2/admin/reimport-instructions': answer({ success: true, enqueued: 5 }),
  });
  try {
    await switchTab(o.w, 'monitor');
    const actions = ['triggerCsvSync', 'queueCatalogImages', 'redownloadMissingImages', 'reimportMissingInstructions'];
    for (const a of actions) {
      const b = press(o, a);
      assert.ok(await waitFor(() => !b.disabled), `${a} usable again after a refusal`);
    }
    assert.ok(await waitFor(() => /Dienst beschäftigt/.test(toasts(o.d))));
    refuse = false;
    for (const a of actions) press(o, a);
    assert.ok(
      await waitFor(() =>
        /1.200 waren schon vorhanden|1’200 waren schon vorhanden|1200 waren schon vorhanden/.test(toasts(o.d)),
      ),
      toasts(o.d),
    );
    assert.match(toasts(o.d), /3 Fehlanzeigen zurückgenommen/);
    assert.match(toasts(o.d), /geschätzt 9 Min\./);
  } finally {
    o.w.close();
  }
});

test('the Brickset queue: error, empty, entries, retry and removal', async () => {
  let state = 'error';
  let retryOk = false;
  const entries = [
    {
      created_at: /** @type {null} */ (null),
      set_number: '10294-1',
      name: 'Titanic',
      attempts: 2,
      retry_after: '2026-12-20',
      last_error: 'HTTP 500',
    },
    {
      created_at: /** @type {null} */ (null),
      set_number: '6020-1',
      name: /** @type {null} */ (null),
      attempts: 1,
      retry_after: /** @type {null} */ (null),
      last_error: /** @type {null} */ (null),
    },
  ];
  const o = await openUi({
    '/v2/admin/brickset-queue': () =>
      state === 'error'
        ? NO
        : state === 'empty'
          ? { success: true, count: 0, entries: [], total: 0, page: 1, page_size: 50 }
          : { success: true, count: 2, entries, total: 2, page: 1, page_size: 50 },
    '/v2/admin/brickset-queue/10294-1/retry': () => (retryOk ? { success: true } : NO),
    '/v2/admin/brickset-queue/6020-1': { success: true },
  });
  try {
    await switchTab(o.w, 'monitor');
    if (!o.d.getElementById('brickset-queue-panel')) {
      const panel = o.d.createElement('div');
      panel.id = 'brickset-queue-panel';
      panel.hidden = true;
      o.d.getElementById('tab-monitor').append(panel);
    }
    const panel = o.d.getElementById('brickset-queue-panel');
    const toggle = press(o, 'toggleBricksetQueue');
    assert.ok(await waitFor(() => /Fehler beim Laden/.test(panel.textContent)));
    toggle.click();
    assert.equal(panel.hidden, true, 'collapsed again');
    state = 'empty';
    toggle.click();
    assert.ok(await waitFor(() => /Keine Einträge/.test(panel.textContent)));
    state = 'full';
    toggle.click();
    toggle.click();
    assert.ok(await waitFor(() => panel.querySelectorAll('.job-error-item').length === 2));
    assert.match(panel.textContent, /10294-1 — Titanic/);
    assert.ok(panel.querySelector('#bsq-10294-1 details'), 'the last error can be opened');
    panel.querySelector('[data-click="retryBricksetQueueEntry"][data-arg="10294-1"]').click();
    assert.ok(await waitFor(() => /Fehler beim erneuten Versuch/.test(toasts(o.d))));
    retryOk = true;
    panel.querySelector('[data-click="retryBricksetQueueEntry"][data-arg="10294-1"]').click();
    assert.ok(
      await waitFor(() => /10294-1/.test(toasts(o.d)) && o.calls.filter(c => c.url.endsWith('/retry')).length === 2),
    );
    await tick(30);
    panel.querySelector('[data-click="deleteBricksetQueueEntry"][data-arg="6020-1"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => /6020-1 entfernt/.test(toasts(o.d))));
    assert.equal(o.d.getElementById('bsq-6020-1'), null);
  } finally {
    o.w.close();
  }
});
