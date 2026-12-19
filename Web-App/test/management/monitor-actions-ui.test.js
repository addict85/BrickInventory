/**
 * The monitor's buttons for background work (views/admin/admin.js) in jsdom: each one starts its
 * job, locks itself while the request runs and says in a toast what was queued; the catalog images
 * name what is pending, what was already there, the retried misses and the estimate. The price run's
 * status shows its progress while it runs and its last result afterwards.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  queueCatalogImages() names only the pending images (the `skipped` branch removed) → red: “the
 *      catalog images name pending, present, retried and the estimate”
 *   B  reimportMissingInstructions() reports a fixed text without the number → red: “the other
 *      buttons start their job and say so”
 *   C  pollJobStatus() no longer calls showJobProgress() while the run is active → red: “the price run
 *      shows its progress, then its last result”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, SIGNED_IN } = require('../helpers/ui');

/** @param {string} status */
const tile = status => ({
  status,
  progress: 0,
  total: 0,
  sub_parts: /** @type {unknown[]} */ ([]),
  can_redownload: true,
});
const JOBS = {
  ...SIGNED_IN['/v2/admin/jobs'],
  jobs: { instrQueue: tile('idle'), csvImport: tile('idle'), imgDl: tile('idle') },
};

/** @param {object} answers */
async function monitor(answers) {
  const o = await openUi({ '/v2/admin/jobs': JOBS, ...answers });
  await switchTab(o.w, 'monitor');
  assert.ok(await o.waitFor(() => o.d.querySelector('[data-click="queueCatalogImages"]')), 'the tiles arrived');
  return o;
}

const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;
/** @param {string} action */
const button = (/** @type {import('../helpers/ui').UiDocument} */ d, /** @type {string} */ action) =>
  d.querySelector(`#tab-monitor [data-click="${action}"]`);

test('the catalog images name pending, present, retried and the estimate', async () => {
  /** @type {(value: any) => void} */
  /** @type {((v: unknown) => void) | undefined} */
  let answer;
  const { w, d } = await monitor({
    '/v2/admin/catalog-images': () =>
      new Promise(r => {
        answer = r;
      }),
  });
  try {
    button(d, 'queueCatalogImages').click();
    assert.ok(await waitFor(() => typeof answer === 'function'), 'request sent');
    assert.equal(button(d, 'queueCatalogImages').disabled, true, 'locked while it runs');
    /** @type {(v: unknown) => void} */ (answer)({
      success: true,
      queued: 3,
      pending: 1200,
      skipped: 40,
      discarded: 7,
      duration_minutes: 25,
    });
    assert.ok(await waitFor(() => toasts(d).includes('in der Warteschlange')), toasts(d));
    assert.match(toasts(d), /1[’'.\s]?200 Bilder in der Warteschlange · 40 waren schon vorhanden/);
    assert.match(toasts(d), /7 Fehlanzeigen zurückgenommen/);
    assert.match(toasts(d), /geschätzt 25 Min\./);
  } finally {
    w.close();
  }
});

test('the other buttons start their job and say so', async () => {
  const { w, d, calls } = await monitor({
    '/v2/admin/trigger-csv-sync': { success: true },
    '/v2/admin/redownload-missing-images': { success: true, message: 'ok' },
    '/v2/admin/reimport-instructions': { success: true, enqueued: 12 },
  });
  try {
    button(d, 'triggerCsvSync').click();
    assert.ok(await waitFor(() => toasts(d).includes('CSV-Abgleich gestartet')), toasts(d));
    button(d, 'redownloadMissingImages').click();
    assert.ok(await waitFor(() => toasts(d).includes('Fehlende Bilder werden neu heruntergeladen')), toasts(d));
    button(d, 'reimportMissingInstructions').click();
    assert.ok(await waitFor(() => toasts(d).includes('12 Sets in die Warteschlange gestellt')), toasts(d));
    for (const path of ['trigger-csv-sync', 'redownload-missing-images', 'reimport-instructions'])
      assert.ok(
        calls.some(c => c.method === 'POST' && c.url.endsWith(`/v2/admin/${path}`)),
        path,
      );
  } finally {
    w.close();
  }
});

test('the price run shows its progress, then its last result', async () => {
  let running = true;
  const { w, d } = await monitor({
    '/v2/admin/job-status': () => ({
      success: true,
      job: running
        ? {
            running: true,
            last_run: /** @type {null} */ (null),
            next_run: /** @type {null} */ (null),
            last_errors: 0,
            log: /** @type {unknown[]} */ ([]),
            progress: { current: 3, total: 12, set: '10497-1' },
          }
        : {
            running: false,
            last_run: '2026-12-12T08:00:00Z',
            next_run: /** @type {null} */ (null),
            last_errors: 2,
            last_updated: 40,
            last_duration: 95000,
            log: /** @type {unknown[]} */ ([]),
          },
      rate_limit: { count: 0, limit: 0, remaining: 0 },
    }),
  });
  try {
    assert.ok(await waitFor(() => d.getElementById('job-progress-wrap').hidden === false), 'progress shown');
    assert.equal(d.getElementById('job-prog-txt').textContent, '3/12');
    assert.match(d.getElementById('job-status-detail').textContent, /10497-1/);
    assert.equal(d.getElementById('btn-job-trigger').disabled, true, 'no second run');
    running = false;
    await switchTab(w, 'gallery');
    await switchTab(w, 'monitor');
    assert.ok(await waitFor(() => d.getElementById('job-dot').dataset.state === 'warn'), 'errors in the last run');
    assert.match(d.getElementById('job-status-detail').textContent, /40 .* · 2 Fehler · 1 min 35 s/);
    assert.equal(d.getElementById('job-progress-wrap').hidden, true);
  } finally {
    w.close();
  }
});
