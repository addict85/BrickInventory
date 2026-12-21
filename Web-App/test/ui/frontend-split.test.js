/**
 * The delivered bundle starts without the administration, setup, vouchers and barcode code, nor the
 * menu's rarely used pages (alerts, locations, household, data, trash, comparison, app): those parts
 * sit in chunks that main.js loads with import() (on-demand.js). Measured on a real build.
 *
 * Counter-checks (08.12.2026, each alone, reset afterwards):
 *   A  `import './views/admin/server-admin.js';` back into main.js → red: “startup carries no admin code”
 *      (the SMTP test path in a startup file)
 *   B  `import './setup-entry.js';` statically in main.js → red: “startup carries no admin
 *      code” (setup-status.js at startup)
 *   C  (12.12.2026) `import './vouchers-entry.js';` statically in main.js → red: same test
 *      (vouchers.js at startup)
 *   D  `import './views/wanted/wanted-xml.js';` statically in main.js → red: same test
 *      (the wanted-list import at startup)
 *   E  (14.12.2026) `import './views/finances/finances.js';` statically in main.js → red: same test
 *      (the finance valuation at startup)
 *   F  `import './views/catalog/catalog-detail.js';` statically in main.js → red: same test (cat-m-add at startup)
 *   G  (20.12.2026, intended) `import './shares-entry.js';` statically in main.js → red: same test
 *      (the shares page and /extend at startup)
 *   H  (21.12.2026) `import './views/alerts/alerts.js';` statically in main.js → red: same test
 *      (alerts-csv-status at startup); `import './views/app/pairing.js';` → red: same test (/v2/auth/qr-token)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildDelivery, startupFiles } = require('../../scripts/build-frontend');

/** Strings that survive minifying (addresses, element ids); each belongs to exactly one module of a part. */
const ON_DEMAND_ONLY = {
  'views/admin/server-admin.js': '/v2/settings/smtp-test',
  'views/admin/admin.js': '/v2/admin/brickset-queue',
  'components/monitor.js': '/v2/admin/jobs',
  'components/setup-status.js': 'es-ca-fp',
  'views/setup/setup.js': '/v2/settings/setup/complete',
  'views/gallery/barcode-reader.js': '/v2/sets/barcode/',
  'views/vouchers/vouchers.js': '/v2/vouchers/pdf',
  'views/vouchers/voucher-files.js': '/v2/vouchers/export/pdf-grant',
  'views/partslist/build-list-export.js': '/v2/sets/partslist-pdf/download/',
  'views/wanted/wanted-xml.js': '/v2/wanted-list/import/xml',
  'views/finances/finances.js': '/v2/finance/valuation',
  'components/value-curve.js': 'bim_finance_period',
  'views/catalog/catalog.js': '/v2/catalog/meta',
  'views/catalog/catalog-detail.js': 'cat-m-add',
  'views/shares/shares.js': '/extend',
  'views/shares/markup.js': 'shares-new',
  'views/alerts/alerts.js': 'alerts-csv-status',
  'views/alerts/markup.js': 'alerts-new-card',
  'views/locations/storage-locations.js': 'storage-new',
  'views/household/household.js': 'household-redeem-code',
  'views/data/data-export.js': 'data-export-zip',
  'views/trash/markup.js': 'trash.hint',
  'views/comparison/markup.js': 'comparison-form',
  'views/app/pairing.js': '/v2/auth/qr-token',
  'views/app/markup.js': 'qr-validity',
};

test('startup carries no admin code, the parts follow as chunks', { timeout: 60_000 }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teilung-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  buildDelivery(dir);
  const { startup, onDemand } = startupFiles(dir);
  const read = (/** @type {string[]} */ files) => files.map(f => fs.readFileSync(path.join(dir, f), 'utf8'));
  const atStart = read(startup).join('\n');
  const later = read(onDemand).join('\n');

  for (const [module, marker] of Object.entries(ON_DEMAND_ONLY)) {
    assert.ok(!atStart.includes(marker), `${module} is loaded at startup (${marker})`);
    assert.ok(later.includes(marker), `${module} is in no chunk (${marker})`);
  }
  const size = (/** @type {string[]} */ files) => files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(size(onDemand) > 30_000, `only ${size(onDemand)} bytes on demand`);
  assert.ok(size(startup) < size([...startup, ...onDemand]) - 30_000, 'startup is not smaller');
  // A chunk importing the entry by its bare name would run the app a second time next to the
  // stamped `app.bundle.js?v=…` of the page.
  assert.ok(!later.includes('app.bundle'), 'a chunk imports the entry');
});
