/**
 * Markup that only the administration and the setup show travels in their chunks, not in
 * index.html (generic/templates.js): the page keeps empty placeholders, and when the part loads its
 * template fills them translated, with the tab title's icon and with actions trusted like the page's
 * own markup.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in mountTemplate() translateWithin(slot) removed → red: “the monitor arrives in the account's
 *      language” (German title in an English session)
 *   B  in mountTemplate() adoptStaticMarkup(slot) removed → red: “its actions count as our own”
 *   C  the templateMounted subscription in navigation.js removed → red: “the title has the tab's icon”
 *   D  `<!-- include admin/monitor.html -->` back into views/index.html (import in markup.js kept) →
 *      the build refuses: “Templates both in the page and in a part”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildTestBundle } = require('./helpers/bundle');

process.env.TEST_BUNDLE = buildTestBundle(
  'part-templates',
  "import { isTrusted } from './core/registry.js';\nwindow.__isTrusted = isTrusted;\n",
);
const { openUi, switchTab, waitFor } = require('./helpers/ui');

const MONITOR = {
  '/v2/admin/job-status': { success: true, job: { running: false } },
  '/v2/admin/jobs': { success: true, jobs: {}, schedules: {}, db: { csv_cache: {}, bl_mapping: {} } },
  '/v2/admin/job-queue': {
    success: true,
    summary: [],
    job_process: { running: true },
    pauses: [],
    image_demand: 0,
    jobs: [],
  },
};

/** @param {Document} d @param {string[]} ids */
function emptyPlaceholders(d, ids) {
  for (const id of ids) {
    assert.ok(d.getElementById(id), `placeholder #${id} is on the page`);
    assert.equal(d.getElementById(id)?.childElementCount, 0, `#${id} is empty until its part loads`);
  }
}

test('the page leaves the part templates out', async () => {
  // The setup part loads with every login page (its check button), so only the delivered file shows it.
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  for (const id of ['wiz-title', 'es-title', 'pw-tit', 'monitor-content'])
    assert.ok(!page.includes(`id="${id}"`), `#${id} is delivered in index.html`);
  const { w, d } = await openUi();
  try {
    emptyPlaceholders(d, ['tab-monitor', 'pw-modal']);
  } finally {
    w.close();
  }
});

test('opening the monitor mounts its template', async t => {
  const { w, d } = await openUi(MONITOR, { language: 'en' });
  t.after(() => w.close());
  await switchTab(w, 'monitor');
  const title = await waitFor(() => d.querySelector('#tab-monitor .ptitle'));
  assert.ok(title, 'the monitor template arrived');

  await t.test("the monitor arrives in the account's language", () => {
    assert.equal(
      d.querySelector('#tab-monitor .ptitle [data-i18n="monitor.title"]')?.textContent,
      w.I18N_EN['monitor.title'],
    );
  });
  await t.test("the title has the tab's icon", async () => {
    assert.ok(await waitFor(() => d.querySelector('#tab-monitor .ptitle-icon svg')), 'no icon before the title');
  });
  await t.test('its actions count as our own', () => {
    const button = d.querySelector('#tab-monitor [data-click="openLogViewer"]');
    assert.ok(button, 'log viewer button in the template');
    assert.equal(w.__isTrusted(button), true);
  });
});
