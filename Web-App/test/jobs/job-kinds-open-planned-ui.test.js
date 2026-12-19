/**
 * Background jobs → “jobs per kind” and the individual jobs:
 * - a waiting job due later is the planned next run of a schedule. It shows as “next run” and is not
 *   counted as open, so “open” does not stay at 1 after “now”;
 * - “clear” appears only where something would go (the regular scheduled run is spared);
 * - the failed jobs the table counts appear in the list with their error.
 * The queue answers like the server: only the statuses the request asks for (default waiting, running).
 *
 * Counter-checks (measured 10.12.2026, each alone, bundle rebuilt):
 *   A  in job-list.js the branch `Date.parse(a.due_at) > now` deleted → red: “a planned run is not open”
 *   B  the clear button back to `number[kind].pending ?` → red: “clear only where something would go”
 *   C  `?status=pending,running,error` removed from the request → red: “the failed job is listed …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('../helpers/ui');

test('open, planned and failed jobs', async () => {
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const earlier = new Date(Date.now() - 60_000).toISOString();
  /** @param {string} id @param {string} type @param {string} status @param {string} due */
  const job = (id, type, status, due, more = {}) => ({
    id,
    type,
    status,
    attempts: status === 'error' ? 3 : 0,
    max_attempts: 3,
    due_at: due,
    created_at: earlier,
    error_message: /** @type {null} */ (null),
    ...more,
  });
  const jobs = [
    job('1', 'exchange_rates', 'pending', later, { scheduled: true }),
    job('2', 'price_fetch', 'pending', earlier),
    job('3', 'price_fetch', 'pending', later, { scheduled: true }),
    job('4', 'catalog_followup', 'error', earlier, { error_message: 'Rebrickable antwortet nicht' }),
  ];
  const { w, d, waitFor, settle } = await openUi({
    '/v2/admin/job-status': { success: true, job: { running: false } },
    '/v2/admin/jobs': { success: true, jobs: {}, schedules: {}, db: { csv_cache: {}, bl_mapping: {} } },
    '/v2/admin/job-queue': (/** @type {string} */ url) => {
      const wanted = (new URL(url, 'http://x').searchParams.get('status') || 'pending,running').split(',');
      return {
        success: true,
        jobs: jobs.filter(a => wanted.includes(a.status)),
        summary: [
          { type: 'catalog_followup', status: 'error', count: 1 },
          { type: 'exchange_rates', status: 'pending', count: 1 },
          { type: 'price_fetch', status: 'pending', count: 2 },
        ],
        job_process: { running: true },
        image_demand: 0,
        pauses: /** @type {unknown[]} */ ([]),
      };
    },
  });
  try {
    await switchTab(w, 'monitor');
    await settle();
    assert.ok(await waitFor(() => d.querySelectorAll('.mon-kinds tbody tr').length === 3), 'Table');
    const rows = Object.fromEntries(
      [...d.querySelectorAll('.mon-kinds tbody tr')].map(row => [
        row.cells[0].textContent.trim(),
        {
          open: row.cells[1].querySelector('.mon-digit')?.textContent.trim(),
          next: row.cells[4].textContent.trim() !== '',
          clear: !!row.querySelector('[data-click="emptyJobKind"]'),
        },
      ]),
    );
    const r = Object.values(rows);
    assert.deepEqual(
      r.map(x => x.open).sort(),
      ['0', '0', '1'],
      'a planned run is not open (rates 0, prices 1 of 2, follow-up 0)',
    );
    assert.equal(r.filter(x => x.next).length, 2, 'rates and prices show the next run');
    assert.equal(r.filter(x => x.clear).length, 1, 'clear only where something would go (prices)');
    const listed = [...d.querySelectorAll('.mon-single tbody tr')].map(row => row.textContent);
    assert.ok(
      listed.some(t => t.includes('Rebrickable antwortet nicht')),
      `the failed job is listed with its error: ${listed.join(' | ')}`,
    );
  } finally {
    w.close();
  }
});
