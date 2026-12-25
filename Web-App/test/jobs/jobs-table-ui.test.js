/**
 * The background jobs table on the real bundle in jsdom: labelled columns, the error in its row, times in 24 h, and a schedule
 * field that rejects anything but HH:MM.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  hint column of the job row without the error box → red: “background jobs”
 *   B  (12.11.2026, schedule fields now in the settings) the check for HH:MM removed in saveJobTime → red:
 *      “background jobs” (aria-invalid missing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('background jobs: labeled columns, error in the row, time in 24 h', async () => {
  const { w, d, calls } = await openUi({
    '/v2/admin/job-status': { success: true, job: { running: false } },
    '/v2/admin/jobs': {
      success: true,
      jobs: { csvImport: { status: 'done', label: 'CSV' } },
      schedules: { csvImport: { type: 'daily', time: '03:00' } },
      db: { csv_cache: { parts: 5 }, bl_mapping: {} },
    },
    '/v2/admin/job-queue': {
      success: true,
      summary: [{ type: 'exchange_rates', status: 'error', count: 1 }],
      job_process: { running: true },
      pauses: [],
      image_demand: 0,
      jobs: [
        {
          id: '9',
          type: 'exchange_rates',
          status: 'error',
          error_message: 'ENOTFOUND ecb',
          attempts: 6,
          max_attempts: 6,
        },
      ],
    },
  });
  try {
    await switchTab(w, 'monitor');
    await waitFor(() => d.querySelector('#jobs-card table') && d.querySelector('#monitor-content table'));
    const headers = [...d.querySelectorAll('#jobs-card .mon-kinds th')].map(text);
    assert.deepEqual(headers, ['Art', 'Offen', 'Läuft', 'Aufgegeben', 'Nächster Lauf', 'Aktionen']);
    assert.ok(d.querySelector('#jobs-card tbody tr .error-box'), 'error not in the row of its job');
    assert.equal(d.querySelectorAll('#tab-monitor h1, #tab-monitor h2').length, 5);
    assert.match(text(d.querySelector('#monitor-content .mon-plan')), /03:00/);
    await switchTab(w, 'settings');
    await waitFor(() => d.querySelector('#settings-schedules input.mon-time'));
    const time = d.querySelector('#settings-schedules input.mon-time');
    assert.equal(time.type, 'text');
    time.value = '3:5';
    time.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(time.getAttribute('aria-invalid'), 'true');
    time.value = '4:30';
    time.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(() => calls.some(a => a.url.endsWith('/v2/admin/job-schedule')));
    assert.equal(
      JSON.parse(
        /** @type {import('../helpers/ui').UiCall} */ (calls.find(a => a.url.endsWith('/v2/admin/job-schedule'))).body,
      ).time,
      '04:30',
    );
  } finally {
    w.close();
  }
});
