/**
 * The entry time zone that the trigger acquisition_day() reads lands in global_settings through the
 * settings area: schemaReady() syncs it after the schema, the runtime role writes it via the system role.
 *
 * Counter-checks (14.12.2026, each on its own):
 *   A  the syncEntryTimeZone call dropped from schemaReady() in startup/database.ts → red:
 *      “schemaReady writes the configured zone”
 *   B  the runtime branch of syncEntryTimeZone writes over its own pool (writeGlobalValueAsOwner) → red:
 *      “the runtime role writes the zone through the system role” (permission denied for global_settings)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const q = require('../helpers/sources');
const _req = q.buildAndRequire();
const { accessOrSkip } = require('../helpers/db');
test.after(() =>
  q
    .testData()
    .pool.end()
    .catch(() => {}),
);

const ZONE = "SELECT value FROM global_settings WHERE key = 'erfassung_zeitzone'";
const storeZone = (/** @type {string} */ zone) =>
  q
    .testData()
    .run(
      "INSERT INTO global_settings (key, value) VALUES ('erfassung_zeitzone', $1) ON CONFLICT (key) DO UPDATE SET value = $1",
      [zone],
    );

test('the runtime role writes the zone through the system role', async t => {
  const access = await accessOrSkip(t, _req);
  if (!access) return;
  await storeZone('UTC');
  await q.testServices().settings.syncEntryTimeZone('Pacific/Kiritimati');
  assert.equal((await q.testData().get(ZONE))?.value, 'Pacific/Kiritimati');
});

test('schemaReady writes the configured zone', async t => {
  const access = await accessOrSkip(t, _req);
  if (!access) return;
  t.after(() => q.environment({ ACQUISITION_TIME_ZONE: undefined }));
  q.environment({ ACQUISITION_TIME_ZONE: 'Asia/Kathmandu' });
  await storeZone('UTC');
  const { schemaReady } = require(path.join(q.DIST, 'startup', 'database.js'));
  await schemaReady(access, q.testServices());
  assert.equal((await q.testData().get(ZONE))?.value, 'Asia/Kathmandu');
});
