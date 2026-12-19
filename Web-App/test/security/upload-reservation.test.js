/**
 * Upload quota with concurrent uploads (reserveUpload in src/http/fileUpload.ts): the bytes of an upload
 * still being written count for the next check, so two uploads that each fit alone cannot both take the
 * last space; the release gives the bytes back.
 *
 * Counter-checks (each alone):
 *   A  `own` (the open bookings) dropped from the quota check → red: “two concurrent uploads do not both
 *      fit into the same space” (the second is accepted)
 *   B  the release without `pending.byFolder` bookkeeping → red: “after the release the space is free again”
 *   C  the check and the booking without `turn` (both checks read before either books) → red: the first test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const _req = require('../helpers/sources').buildAndRequire();
const { reserveUpload } = _req('src/http/fileUpload.js');
const MB = 1024 * 1024;
/** One megabyte per account; the total limit far away, so only the quota decides. */
const LIMITS = { uploadQuotaMb: 1, uploadTotalMb: 1_000_000 };

test('upload reservations', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));

  await t.test('two concurrent uploads do not both fit into the same space', async () => {
    const outcome = await Promise.allSettled([
      reserveUpload(0.6 * MB, LIMITS, folder),
      reserveUpload(0.6 * MB, LIMITS, folder),
    ]);
    assert.deepEqual(
      outcome.map(o => o.status),
      ['fulfilled', 'rejected'],
    );
    const refusal = /** @type {PromiseRejectedResult} */ (outcome[1]).reason;
    assert.equal(refusal.code, 'upload_quota_full');
    /** @type {PromiseFulfilledResult<() => void>} */ (outcome[0]).value();
  });

  await t.test('after the release the space is free again', async () => {
    const release = await reserveUpload(0.6 * MB, LIMITS, folder);
    release();
    release();
    const again = await reserveUpload(0.9 * MB, LIMITS, folder);
    again();
  });

  await t.test('the bytes on disk count as well', async () => {
    fs.writeFileSync(path.join(folder, 'old.pdf'), Buffer.alloc(0.5 * MB));
    await assert.rejects(reserveUpload(0.6 * MB, LIMITS, folder), { code: 'upload_quota_full' });
    const fits = await reserveUpload(0.4 * MB, LIMITS, folder);
    fits();
  });
});
