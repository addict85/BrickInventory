'use strict';

/**
 * Which tests need their counter-check as a patch (tools/counterchecks/lib.js): those about security,
 * money, data loss and sync. A gap would let such a test in unproven; too wide a net asks newcomers for a
 * patch per screen detail.
 *
 * Counter-checks (27.12.2026, each alone):
 *   A  the Android modules' pattern removed → red: “tests about security, money, data loss and sync need a patch”
 *   B  the `-ui|-browser` exemption removed from the subject pattern → red: “screens, layout and tooling do not”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { needsPatch } = require(path.join(__dirname, '..', '..', '..', 'tools', 'counterchecks', 'lib.js'));

test('tests about security, money, data loss and sync need a patch', () => {
  for (const f of [
    'Web-App/test/security/idor-matrix-db.test.js',
    'Web-App/test/security/xss-views-browser.test.js',
    'Web-App/test/finances/money-input.test.js',
    'Web-App/test/collection/csv-import-db.test.js',
    'Web-App/test/collection/set-delete-scope-db.test.js',
    'Web-App/test/ops/backup-restore-db.test.js',
    'Web-App/test/parts/outbox-batch-db.test.js',
    'Android-App/core-security/src/test/java/ch/brickinventoryapp/security/StrictLockTest.kt',
    'Android-App/core-data-sync/src/test/java/ch/brickinventoryapp/datasync/OutboxBatchTest.kt',
    'Android-App/core-model/src/test/java/ch/brickinventoryapp/model/MoneyTest.kt',
  ])
    assert.equal(needsPatch(f), true, f);
});

test('screens, layout and tooling do not', () => {
  for (const f of [
    'Web-App/test/layout/phone-browser.test.js',
    'Web-App/test/finances/price-alert-create-ui.test.js',
    'Web-App/test/ops/old-runs.test.js',
    'Android-App/feature-collection/src/test/java/ch/brickinventoryapp/collection/GalleryScreenTest.kt',
    'Web-App/src/finances/overview.ts',
  ])
    assert.equal(needsPatch(f), false, f);
});
