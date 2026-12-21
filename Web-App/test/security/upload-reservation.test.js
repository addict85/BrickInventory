/**
 * Upload quota with concurrent uploads (reserveUpload in src/http/fileUpload.ts): the bytes of an upload
 * still being written count for the next check, so two uploads that each fit alone cannot both take the
 * last space; the release gives the bytes back. What the rows already book comes from the database (here a
 * stand-in), and an account's uploads never wait for another account's check.
 *
 * Counter-checks (20.12.2026, each alone):
 *   A  `ownPending` (the open bookings) dropped from the quota check → red: “two concurrent uploads do not
 *      both fit into the same space” (the second is accepted)
 *   B  the release without `pending.byAccount` bookkeeping → red: “after the release the space is free again”
 *   C  the booking after a second await (the check reads, awaits, then books) → red: the first test
 *   D  uploadedBytes() ignored in the quota check → red: “the booked bytes count as well”
 *   E  the open bookings of the total dropped → red: “the total limit counts every account's open uploads”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { reserveUpload } = _req('src/http/fileUpload.js');
const MB = 1024 * 1024;
/** One megabyte per account; the total limit far away, so only the quota decides. */
const LIMITS = { uploadQuotaMb: 1, uploadTotalMb: 1_000_000 };

/** The rows' bookings, as the sets area answers them; each answer takes a turn of the event loop. */
function space(/** @type {Record<number, number>} */ booked = {}) {
  const later = (/** @type {number} */ n) => new Promise(r => setImmediate(() => r(n)));
  return {
    booked,
    uploadedBytes: (/** @type {number} */ account) => later(booked[account] ?? 0),
    uploadBytesTotal: () => later(Object.values(booked).reduce((a, b) => a + b, 0)),
  };
}

test('upload reservations', async t => {
  await t.test('two concurrent uploads do not both fit into the same space', async () => {
    const s = space();
    const outcome = await Promise.allSettled([
      reserveUpload(0.6 * MB, LIMITS, s, 1),
      reserveUpload(0.6 * MB, LIMITS, s, 1),
    ]);
    assert.deepEqual(
      outcome.map(o => o.status),
      ['fulfilled', 'rejected'],
    );
    const refusal = /** @type {PromiseRejectedResult} */ (outcome[1]).reason;
    assert.equal(refusal.code, 'upload_quota_full');
    /** @type {PromiseFulfilledResult<() => void>} */ (outcome[0]).value();
  });

  await t.test('another account is not held back by the first', async () => {
    const s = space();
    const first = await reserveUpload(0.9 * MB, LIMITS, s, 2);
    const other = await reserveUpload(0.9 * MB, LIMITS, s, 3);
    first();
    other();
  });

  await t.test('after the release the space is free again', async () => {
    const s = space();
    const release = await reserveUpload(0.6 * MB, LIMITS, s, 4);
    release();
    release();
    const again = await reserveUpload(0.9 * MB, LIMITS, s, 4);
    again();
  });

  await t.test('the booked bytes count as well', async () => {
    const s = space({ 5: 0.5 * MB });
    await assert.rejects(reserveUpload(0.6 * MB, LIMITS, s, 5), { code: 'upload_quota_full' });
    const fits = await reserveUpload(0.4 * MB, LIMITS, s, 5);
    fits();
  });

  await t.test("the total limit counts every account's open uploads", async () => {
    const s = space({ 6: 0.2 * MB });
    const total = { uploadQuotaMb: 1000, uploadTotalMb: 1 };
    const voucher = await reserveUpload(0.5 * MB, total, s);
    await assert.rejects(reserveUpload(0.5 * MB, total, s, 7), { code: 'upload_total_full' });
    voucher();
    const fits = await reserveUpload(0.5 * MB, total, s, 7);
    fits();
  });
});
