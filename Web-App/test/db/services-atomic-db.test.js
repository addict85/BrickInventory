/**
 * Multi-step writes of the services are atomic: account and log,
 * voucher row and PDF, reading and writing when changing a voucher.
 *
 * Counter-checks (measured 13.11.2026, each on its own, dist rebuilt):
 *   A  createAccount (src/account/accounts/accounts.ts) without db.transaction, the body directly →
 *      red: “if the log entry fails, there is no account”
 *   B  setActive() (src/account/admin/adminActions.ts) without withAccessEnd → red:
 *      “… the account stays active”
 *   C  createVoucherWithPdf (src/vouchers/service.ts) without the deletion in the
 *      catch → red: “… no orphaned file”
 *   D  createVoucherWithPdf without db.transaction → red: “… no voucher row”
 *   E  changeVoucher reads with voucher() instead of lockedVoucher() → red:
 *      “two concurrent changes” (the amount of the first got lost)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { accessOrSkip } = require('../helpers/db');

/** Before loading the services: they hold the module object they get when loading.
 * @param {string} rel
 * @param {object} extra
 */
const replace = (rel, extra) => {
  const file = require.resolve(path.join(sources.DIST, rel));
  _req(rel);
  const cached = require.cache[file] ?? assert.fail(`${rel} is not loaded`);
  cached.exports = Object.assign({}, cached.exports, extra);
};
/** @type {Record<string, boolean>} */
const outage = { log: false, rememberPdf: false, writePdf: false };
/** @param {string} was */
const broken = was => {
  throw new Error(`Störung: ${was}`);
};
const realLog = _req('src/account/repository/log.js');
replace('src/account/repository/log.js', {
  logEntry: (/** @type {unknown[]} */ ...a) => (outage.log ? broken('protokoll') : realLog.logEntry(...a)),
});
const realFiles = _req('src/vouchers/voucherFiles.js');
replace('src/vouchers/voucherFiles.js', {
  writeVoucherPdf: (/** @type {unknown[]} */ ...a) =>
    outage.writePdf ? broken('pdf') : realFiles.writeVoucherPdf(...a),
});

/** Two readers: the first waits after reading until the second has begun
 * to read. Without a row lock both then read the same old state. */
/** @type {{ n: number, secondOne: Promise<unknown>, secondPresent?: () => void } | null} */
let limit = null;
const origRepo = _req('src/vouchers/repository/vouchers.js');
/** @param {string} name */
const withLimit =
  name =>
  async (/** @type {unknown[]} */ ...a) => {
    const s = limit;
    const turn = s ? ++s.n : 0;
    if (turn === 2) s?.secondPresent?.();
    const row = await origRepo[name](...a);
    if (turn === 1) await s?.secondOne;
    return row;
  };
replace('src/vouchers/repository/vouchers.js', {
  voucher: withLimit('voucher'),
  lockedVoucher: withLimit('lockedVoucher'),
  rememberVoucherPdf: (/** @type {unknown[]} */ ...a) =>
    outage.rememberPdf ? broken('pdf merken') : origRepo.rememberVoucherPdf(...a),
});

test('services write all or nothing', { concurrency: 1, timeout: 60_000 }, async t => {
  const db = await accessOrSkip(t, _req);
  if (!db) return;
  const NAME = `atomar-${process.pid}`;
  await db.run('DELETE FROM users WHERE username LIKE $1', [`${NAME}%`]);
  /** @param {string} n */
  const fresh = async (n, admin = false) =>
    (
      await db.get(`INSERT INTO users (username, password_hash, is_admin) VALUES ($1, 'x', $2) RETURNING id`, [
        n,
        admin,
      ])
    ).id;
  const chef = await fresh(`${NAME}-chef`, true);
  const user = await fresh(`${NAME}-nutzer`);
  const { account: K, accountAdmin } = require('../helpers/sources').testServices();
  const G = _req('src/vouchers/service.js');
  const dir = path.join(_req('src/vouchers/voucherFiles.js').VOUCHER_DIR, String(user));
  t.after(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await db.run('DELETE FROM users WHERE username LIKE $1', [`${NAME}%`]);
    await db.pool.end().catch(() => {});
  });
  /** @param {string} was
   * @param {Promise<unknown> | (() => Promise<unknown>)} work
   */
  const disrupt = async (was, work) => {
    outage[was] = true;
    try {
      await assert.rejects(work, /Störung/);
    } finally {
      outage[was] = false;
    }
  };

  await t.test('if the log entry fails, there is no account', async () => {
    await disrupt('log', () => K.addAccount(chef, `${NAME}-neu`, 'Ein-Langes-Passwort-2026', false));
    assert.equal(await db.get('SELECT id FROM users WHERE username = $1', [`${NAME}-neu`]), undefined);
    // Without interference account and entry arise together.
    const id = await K.addAccount(chef, `${NAME}-neu`, 'Ein-Langes-Passwort-2026', false);
    const entryRow = await db.get('SELECT action FROM admin_log WHERE target_id = $1', [id]);
    assert.equal(entryRow?.action, 'account_created');
  });

  await t.test('if the log entry fails while locking, the account stays active', async () => {
    await disrupt('log', () => accountAdmin.setActive(chef, user, false));
    assert.equal((await db.get('SELECT is_active FROM users WHERE id = $1', [user])).is_active, true);
  });

  const pdf = Buffer.from('%PDF-1.4\n% Test\n');
  const lines = async () => (await db.all('SELECT id FROM vouchers WHERE user_id = $1', [user])).length;
  const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.pdf')) : []);

  await t.test('if remembering the path fails, no voucher row and no orphaned file remain', async () => {
    const w = { number: '6000111122223333', pin: '123', amount: 25, currency: 'EUR' };
    await disrupt('rememberPdf', () => G.createVoucherWithPdf(user, w, pdf));
    assert.equal(await lines(), 0);
    assert.deepEqual(files(), []);
    await disrupt('writePdf', () => G.createVoucherWithPdf(user, w, pdf));
    assert.equal(await lines(), 0);
    // Without interference: row and file, and the row knows the file.
    const entry = await G.createVoucherWithPdf(user, w, pdf);
    assert.equal(entry.pdf_path, `${user}/${entry.id}.pdf`);
    assert.deepEqual(files(), [`${entry.id}.pdf`]);
    assert.deepEqual(await G.voucherPdf(user, entry.id), pdf);
  });

  await t.test('two concurrent changes lose none', async () => {
    const row = await G.createVoucher(user, { number: '6000444455556666', pin: '111', amount: 10 });
    /** @type {() => void} */
    let secondPresent = () => {};
    const secondOne = new Promise(r => (secondPresent = () => r(undefined)));
    limit = { n: 0, secondOne, secondPresent };
    try {
      await Promise.all([
        G.changeVoucher(user, row.id, { amount: 42 }),
        G.changeVoucher(user, row.id, { pin: '999', number: G.masked(row).number }),
      ]);
    } finally {
      limit = null;
    }
    const now = await G.voucherPlaintext(user, row.id);
    assert.equal(Number(now.amount), 42, 'the amount of the first change got lost');
    assert.equal(now.pin, '999');
    assert.equal(now.number, '6000444455556666');
  });
});
