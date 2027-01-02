/**
 * Markup that only the administration, the setup and the vouchers show travels in their chunks, not
 * in index.html (generic/templates.js): the page keeps empty placeholders, and when the part loads its
 * template fills them translated, with the tab title's icon and with actions trusted like the page's
 * own markup. Other views reach into such a part only through its targets, after it loaded.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in mountTemplate() translateWithin(slot) removed → red: “the monitor arrives in the account's
 *      language” (German title in an English session)
 *   B  in mountTemplate() adoptStaticMarkup(slot) removed → red: “its actions count as our own”
 *   C  the templateMounted subscription in navigation.js removed → red: “the title has the tab's icon”
 *   D  `<!-- include admin/monitor.html -->` back into views/index.html (import in markup.js kept) →
 *      the build refuses: “Templates both in the page and in a part”
 *   E  checkRegistrationEnabled() (login-panels.js) loads the setup part again → red: “the login page
 *      loads the setup part only when asked” (the status dialog is filled before the click)
 *   F  openSourceSettings() (account.js) calls jumpTo('sourceSettings') without waiting for
 *      viewReady('settings') → red: “the key banner leads to the Rebrickable key” (no focus, no section)
 *   G  in mountTemplate() the `admin-only` loop removed → red: “the vouchers arrive with the issuing
 *      country for administrators” (the country stays hidden)
 *   H  showIssuingCountry() left out of loadVouchers() → red: same test (the select shows its first
 *      entry instead of the saved country)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildTestBundle } = require('../helpers/bundle');

process.env.TEST_BUNDLE = buildTestBundle(
  'part-templates',
  "import { isTrusted } from './core/registry.js';\nwindow.__isTrusted = isTrusted;\n",
);
const { openUi, switchTab, view, waitFor } = require('../helpers/ui');

/** @param {Document} d @param {string[]} ids */
function emptyPlaceholders(d, ids) {
  for (const id of ids) {
    assert.ok(d.getElementById(id), `placeholder #${id} is on the page`);
    assert.equal(d.getElementById(id)?.childElementCount, 0, `#${id} is empty until its part loads`);
  }
}

test('the page leaves the part templates out', async () => {
  // An administrator's login loads the setup part (its wizard), so only the delivered file shows it.
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'dist', 'public', 'index.html'), 'utf8');
  for (const id of ['wiz-title', 'es-title', 'pw-tit', 'monitor-content', 'global-settings-grid', 'vouchers-list'])
    assert.ok(!page.includes(`id="${id}"`), `#${id} is delivered in index.html`);
  const { w, d } = await openUi();
  try {
    emptyPlaceholders(d, ['tab-monitor', 'tab-settings', 'pw-modal', 'tab-vouchers']);
  } finally {
    w.close();
  }
});

const SETUP_OPEN = {
  '/v2/setup/state': {
    success: true,
    done: false,
    configured: false,
    steps: [{ id: 'database', ok: true, required: true }],
    ca: { existing: false, download: '/ca.crt' },
    base_url: /** @type {null} */ (null),
    https: false,
    degraded: /** @type {unknown[]} */ ([]),
  },
};

test('the login page loads the setup part only when asked', async () => {
  const { w, d, settle } = await openUi(SETUP_OPEN, { loggedIn: false });
  try {
    assert.ok(await waitFor(() => d.getElementById('btn-setup-check')?.hidden === false), 'check button shown');
    await settle();
    emptyPlaceholders(d, ['setup-status-modal', 'setup-modal']);
    d.getElementById('btn-setup-check').click();
    assert.ok(
      await waitFor(() => d.getElementById('setup-status-modal').classList.contains('open')),
      'the status dialog opens',
    );
    assert.ok(await waitFor(() => d.getElementById('es-row-database')?.classList.contains('ok')), 'the steps arrived');
  } finally {
    w.close();
  }
});

test('the key banner leads to the Rebrickable key', async () => {
  const { w, d } = await openUi({
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de' } },
  });
  try {
    assert.ok(await waitFor(() => d.getElementById('rb-hint').hidden === false), 'banner without a key');
    d.querySelector('#rb-hint [data-click="openRbHint"]').click();
    assert.ok(await waitFor(() => d.activeElement?.id === 'rb-key'), 'the key field has the focus');
    assert.ok(d.getElementById('tab-settings').classList.contains('active'), 'the settings are open');
    assert.ok(d.getElementById('settings-rb').classList.contains('settings-active'), 'at the Rebrickable section');
    assert.equal(w.location.hash, '#/verwaltung/rebrickable');
    assert.equal(d.getElementById('rb-hint').hidden, true, 'the banner made way');
  } finally {
    w.close();
  }
});

test('the vouchers arrive with the issuing country for administrators', async () => {
  const { w, d } = await openUi({
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de', voucher_country: 'en-GB' } },
    '/v2/vouchers': { success: true, vouchers: [] },
  });
  try {
    emptyPlaceholders(d, ['tab-vouchers']);
    await view(w, 'vouchers');
    assert.ok(await waitFor(() => d.getElementById('voucher-country')?.value === 'en-GB'), 'the saved country');
    assert.equal(d.querySelector('#tab-vouchers .voucher-country').hidden, false, 'visible to an administrator');
    assert.equal(d.getElementById('tab-vouchers').classList.contains('active'), true);
    assert.match(d.getElementById('voucher-country-currency').textContent, /GBP/);
  } finally {
    w.close();
  }
});

test('opening the monitor mounts its template', async t => {
  const { w, d } = await openUi({}, { language: 'en' });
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
