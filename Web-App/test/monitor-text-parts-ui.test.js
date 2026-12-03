/**
 * The server sends the sentences of background jobs as codes (TextPart); the page words them in the
 * user's language: the tile names by their key, the subtitles and a job's progress by their codes.
 *
 * Counter-checks (measured 02.12.2026, bundle rebuilt):
 *   A  textFromParts() in text-parts.js returns the bare codes → red: "updated_errors" instead of
 *      the sentence, in de and en
 *   B  serviceName() in monitor.js falls back to the deprecated `label` before the key → red: "OLD-LABEL-7" shown
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('./helpers/ui');

const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const answers = {
  '/v2/admin/job-status': { success: true, job: { running: false } },
  '/v2/admin/jobs': {
    success: true,
    jobs: {
      priceJob: {
        label: 'OLD-LABEL-7',
        status: 'done',
        progress: 0,
        total: 0,
        sub_parts: [{ code: 'updated_errors', values: { upd: 3, err: 1, sec: '2.5' } }],
      },
      imgDl: {
        status: 'idle',
        progress: 0,
        total: 0,
        sub_parts: [
          { code: 'imgs_cached', values: { n: 2 }, ago: 'holding' },
          { code: 'text', values: { text: 'CDN 503' } },
        ],
      },
    },
    schedules: {},
    db: { csv_cache: {}, bl_mapping: {} },
  },
  '/v2/admin/job-queue': {
    success: true,
    summary: [{ type: 'image_followup', status: 'running', count: 1 }],
    job_process: { running: true },
    pauses: [],
    image_demand: 0,
    jobs: [
      {
        id: '5',
        type: 'image_followup',
        status: 'running',
        attempts: 1,
        max_attempts: 3,
        due_at: null,
        deadline_at: null,
        started_at: null,
        created_at: null,
        updated_at: null,
        progress: { parts: [{ code: 'images_all_cached' }] },
        error_message: null,
        scheduled: false,
        waiting: false,
        set_number: null,
      },
    ],
  },
};

const expected = {
  de: [
    'Preise aktualisieren',
    '3 aktualisiert, 1 Fehler — 2.5s',
    'Bestand: Alle 2 Bilder gespeichert · CDN 503',
    'Alle Bilder gespeichert',
  ],
  en: ['Update prices', '3 updated, 1 errors — 2.5s', 'Collection: All 2 images cached · CDN 503', 'All images cached'],
};

for (const language of /** @type {const} */ (['de', 'en'])) {
  test(`tiles and job progress are worded from the codes (${language})`, async () => {
    const { w, d } = await openUi(answers, { language });
    try {
      await switchTab(w, 'monitor');
      await waitFor(() => d.querySelector('#monitor-content table') && d.querySelector('.mon-kinds'));
      const page = `${text(d.getElementById('monitor-content'))} ${text(d.getElementById('jobs-card'))}`;
      for (const shown of expected[language]) assert.ok(page.includes(shown), `missing "${shown}" in: ${page}`);
      assert.ok(!page.includes('OLD-LABEL-7'), 'the deprecated label is shown');
    } finally {
      w.close();
    }
  });
}
