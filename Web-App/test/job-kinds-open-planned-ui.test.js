/**
 * Background jobs → “jobs per kind”: a waiting job due later is the planned next run of a schedule. It
 * shows as “next run” and is not counted as open, so “open” does not stay at 1 after “now”.
 *
 * Counter-checks (measured 10.12.2026, each alone, bundle rebuilt):
 *   A  in job-list.js the branch `Date.parse(a.due_at) > now` deleted → red: “a planned run is not open”
 *      (open 1)
 *   B  the clear button back to `number[kind].pending ?` → red: “a planned run can still be cleared”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('./helpers/ui');

test('a planned run is not open, a due one is', async () => {
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const earlier = new Date(Date.now() - 60_000).toISOString();
  const job = (id, type, due) => ({
    id,
    type,
    status: 'pending',
    attempts: 0,
    max_attempts: 3,
    due_at: due,
    created_at: earlier,
    error_message: null,
  });
  const { w, d, waitFor, settle } = await openUi({
    '/v2/admin/job-status': { success: true, job: { running: false } },
    '/v2/admin/jobs': { success: true, jobs: {}, schedules: {}, db: { csv_cache: {}, bl_mapping: {} } },
    '/v2/admin/job-queue': {
      success: true,
      jobs: [job('1', 'exchange_rates', later), job('2', 'price_fetch', earlier), job('3', 'price_fetch', later)],
      summary: [
        { type: 'exchange_rates', status: 'pending', count: 1 },
        { type: 'price_fetch', status: 'pending', count: 2 },
      ],
      job_process: { running: true },
      image_demand: 0,
      pauses: [],
    },
  });
  try {
    await switchTab(w, 'monitor');
    await settle();
    assert.ok(await waitFor(() => d.querySelectorAll('.mon-kinds tbody tr').length === 2), 'Table');
    const rows = [...d.querySelectorAll('.mon-kinds tbody tr')].map(z => ({
      open: z.cells[1].querySelector('.mon-digit')?.textContent.trim(),
      next: z.cells[4].textContent.trim() !== '',
      clear: !!z.querySelector('[data-click="emptyJobKind"]'),
    }));
    assert.deepEqual(
      rows.map(r => r.open).sort(),
      ['0', '1'],
      'a planned run is not open (exchange rates 0, prices 1 of 2)',
    );
    assert.ok(
      rows.every(r => r.next),
      'both show the next run',
    );
    assert.ok(
      rows.every(r => r.clear),
      'a planned run can still be cleared',
    );
  } finally {
    w.close();
  }
});
