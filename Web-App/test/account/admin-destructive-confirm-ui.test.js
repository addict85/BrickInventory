/**
 * The administrator's destructive steps in "Hintergrundarbeiten" ask first: emptying a job kind names
 * how many waiting jobs go (the regular scheduled run stays), removing a Brickset queue entry names the
 * set. Cancel sends nothing; a refusal shows the server's reason, not a generic "error while deleting".
 * Real bundle in jsdom.
 *
 * Counter-checks (measured 07.12.2026, each alone, bundle rebuilt):
 *   A  in job-list.js emptyJobKind() without confirmDelete() → red: “emptying a job kind …” (no dialog)
 *   B  `clearable` without subtracting the scheduled run → red: “emptying a job kind …” (3 instead of 2)
 *   C  in admin.js deleteBricksetQueueEntry() without confirmDelete() → red: “removing a Brickset …”
 *   D  the refusal back to a generic toast → red: “removing a Brickset …” (server reason missing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

/** @param {HTMLElement} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const MONITOR = {
  '/v2/admin/job-status': { success: true, job: { running: false } },
  '/v2/admin/jobs': {
    success: true,
    jobs: {
      bricksetRetry: {
        label: 'Brickset',
        status: 'done',
        progress: 0,
        total: 1,
        sub_parts: /** @type {unknown[]} */ ([]),
      },
    },
    schedules: {},
    db: { csv_cache: {}, bl_mapping: {} },
  },
  '/v2/admin/job-queue': {
    success: true,
    jobs: /** @type {unknown[]} */ ([]),
    summary: /** @type {unknown[]} */ ([]),
    job_process: { running: true },
    image_demand: 0,
    pauses: /** @type {unknown[]} */ ([]),
  },
};
const JOB = {
  id: '7',
  type: 'prices',
  status: 'pending',
  attempts: 0,
  max_attempts: 3,
  due_at: /** @type {null} */ (null),
  deadline_at: /** @type {null} */ (null),
  started_at: /** @type {null} */ (null),
  created_at: /** @type {null} */ (null),
  updated_at: /** @type {null} */ (null),
  progress: /** @type {null} */ (null),
  error_message: /** @type {null} */ (null),
  scheduled: true,
  waiting: false,
  set_number: /** @type {null} */ (null),
};

/** @param {Document} d */
async function dialog(d) {
  const modal = d.getElementById('confirm-modal');
  assert.ok(await waitFor(() => modal.classList.contains('open')), 'the question appears');
  return text(modal);
}

test('emptying a job kind names the waiting jobs and asks first', async () => {
  /** @type {unknown[]} */
  const deletes = [];
  const { w, d, settle } = await openUi({
    ...MONITOR,
    '/v2/admin/job-queue': {
      success: true,
      jobs: [JOB],
      summary: [{ type: 'prices', status: 'pending', count: 3 }],
      job_process: { running: true },
      image_demand: 0,
      pauses: [],
    },
    '/v2/admin/job-queue/kind/prices': (
      /** @type {string} */ _url,
      /** @type {import('../helpers/ui').UiRequest} */ o,
    ) => {
      deletes.push(o?.method);
      return { success: true, kind: 'prices', removed: 2 };
    },
  });
  try {
    await switchTab(w, 'monitor');
    await settle();
    const clear = () => d.querySelector('[data-click="emptyJobKind"][data-arg="prices"]');
    assert.ok(await waitFor(() => clear()), 'clear button');
    clear().click();
    assert.match(await dialog(d), /2 wartende Aufträge werden entfernt/);
    d.getElementById('cd-cancel').click();
    await tick(50);
    assert.deepEqual(deletes, [], 'cancel sends nothing');

    clear().click();
    await dialog(d);
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => deletes.length === 1));
    assert.deepEqual(deletes, ['DELETE']);
  } finally {
    w.close();
  }
});

test('removing a Brickset queue entry asks first and shows the server reason', async () => {
  /** @type {number[]} */
  const deletes = [];
  const { w, d, settle } = await openUi({
    ...MONITOR,
    '/v2/admin/brickset-queue': {
      success: true,
      total: 1,
      page: 1,
      page_size: 50,
      count: 1,
      entries: [
        { created_at: null, set_number: '10001-1', name: 'Test', attempts: 2, retry_after: null, last_error: null },
      ],
    },
    '/v2/admin/brickset-queue/10001-1': () => {
      deletes.push(1);
      return { $status: 404, success: false, error: 'Eintrag nicht gefunden', code: 'not_found' };
    },
  });
  try {
    await switchTab(w, 'monitor');
    await settle();
    const toggle = () => d.querySelector('[data-click="toggleBricksetQueue"]');
    assert.ok(await waitFor(() => toggle()), 'queue button');
    toggle().click();
    const remove = () => d.querySelector('[data-click="deleteBricksetQueueEntry"]');
    assert.ok(await waitFor(() => remove()), 'entry');
    remove().click();
    assert.match(await dialog(d), /10001-1 wird nicht mehr bei Brickset versucht/);
    d.getElementById('cd-cancel').click();
    await tick(50);
    assert.deepEqual(deletes, [], 'cancel sends nothing');

    remove().click();
    await dialog(d);
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => deletes.length === 1));
    assert.ok(
      await waitFor(() => text(d.getElementById('toasts')).includes('Eintrag nicht gefunden')),
      'server reason',
    );
  } finally {
    w.close();
  }
});
