/**
 * Secrets are bound to their place (v2: AES-GCM with column, account and
 * row as additionally authenticated data): a ciphertext copied into
 * another account, another row or column cannot be read there.
 * Reading no longer accepts plain text and v1; the start re-encrypts
 * v1 and plain text beforehand — database and voucher PDFs.
 *
 * Counter-checks (measured 01.11.2026):
 *   A  setAAD() deleted in seal() and open() → red: “swapped …”
 *      (the PIN is readable in the foreign account)
 *   B  decrypt() again returns plain text without a prefix → red:
 *      “plain text and v1 …”
 *   C  prepareDatabase() without encryptLegacySecrets() → red:
 *      “a v1 legacy stock …” (TOTP and SMTP password stay v1)
 *   D  encryptLegacyVoucherFiles() no longer reads BIENC1 (only
 *      plain text) → red: “a v1 legacy stock …” (PDF stays BIENC1)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATA_KEY = crypto.randomBytes(32).toString('base64');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-kontext-'));
fs.mkdirSync(path.join(SANDBOX, 'data'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, 'package.json'), '{"name":"sandkasten"}');
process.env.APP_ROOT = SANDBOX;

const { buildAndRequire, testData, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const g = _req('src/infra/secret.js');
const gr = {
  ..._req('src/vouchers/repository/vouchers.js'),
  ...require('../helpers/sources').testArea('vouchers').vouchers,
};
const files = _req('src/vouchers/voucherFiles.js');
const zf = _req('src/factors/secondFactor.js');
const settings = _req('src/settings/settings.js');
const idem = _req('src/idempotency/service.js');

/** The format before the context: AES-GCM with the raw key, without AAD.
 * @param {Buffer} data
 */
function roh1(data) {
  const iv = crypto.randomBytes(12),
    c = crypto.createCipheriv('aes-256-gcm', Buffer.from(process.env.DATA_KEY, 'base64'), iv);
  const d = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]);
}
/** @param {string} plain */
const asV1 = plain => 'v1:' + roh1(Buffer.from(plain, 'utf8')).toString('base64');
const PDF = Buffer.from('%PDF-1.4\nGutschein 5045076374450099999 PIN 4711\n%%EOF\n');

test('secrets with context', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = [`kontext_a_${process.pid}`, `kontext_b_${process.pid}`];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push((await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [n])).id);
  const KEY = ['smtp_pass', 'brickset_api_key'];
  const prior = await db.all('SELECT key, value FROM global_settings WHERE key = ANY($1)', [KEY]);
  t.after(async () => {
    await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
    for (const row of prior)
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2)', [row.key, row.value]);
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
  const [a, b] = ids;
  /** @param {() => Promise<any>} f */
  const stumm = async f => {
    const w = console.warn;
    console.warn = () => {};
    try {
      return await f();
    } finally {
      console.warn = w;
    }
  };
  /** @param {number} uid @param {string} id */
  const pinOf = async (uid, id) => (await gr.voucher(uid, id)).pin;

  await t.test('swapped between accounts, rows and columns nothing is readable anymore', async () => {
    const ga = await gr.createVoucher(a, {
      number: '5045076374450011111',
      pin: '1111',
      amount: 10,
      currency: 'CHF',
    });
    const ga2 = await gr.createVoucher(a, {
      number: '5045076374450022222',
      pin: '2222',
      amount: 10,
      currency: 'CHF',
    });
    const gb = await gr.createVoucher(b, {
      number: '5045076374450033333',
      pin: '3333',
      amount: 10,
      currency: 'CHF',
    });
    assert.deepEqual(
      [await pinOf(a, ga.id), await pinOf(b, gb.id)],
      ['1111', '3333'],
      'precondition: readable at its own place',
    );
    /** @param {string} id */
    const row = async id => db.get('SELECT number, pin FROM vouchers WHERE id = $1', [id]);
    // PIN from account a to account b, number within a from one row to another.
    await db.run('UPDATE vouchers SET pin = $1 WHERE id = $2', [(await row(ga.id)).pin, gb.id]);
    await db.run('UPDATE vouchers SET number = $1 WHERE id = $2', [(await row(ga.id)).number, ga2.id]);
    assert.equal(await stumm(() => pinOf(b, gb.id)), null, 'PIN readable in a foreign account');
    assert.equal(await stumm(async () => (await gr.voucher(a, ga2.id)).number), '', 'number readable in another row');

    // TOTP secret from a to b.
    const secretA = await zf.beginSetup(a);
    await zf.beginSetup(b);
    const codeA = zf.hotp(zf.fromBase32(secretA), zf.timeStep(Date.now()));
    await db.run(
      'UPDATE second_factor SET secret = (SELECT secret FROM second_factor WHERE user_id = $1) WHERE user_id = $2',
      [a, b],
    );
    assert.equal(await stumm(() => zf.confirmSetup(b, codeA)), null, 'foreign TOTP secret readable');
    assert.ok(await zf.confirmSetup(a, codeA), 'precondition: the code is valid at its own place');

    // SMTP password into the row of an API key.
    await settings.setGlobalSetting('smtp_pass', 'Smtp-Geheim-1');
    await db.run(`INSERT INTO global_settings (key, value) SELECT 'brickset_api_key', value FROM global_settings WHERE key = 'smtp_pass'
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    assert.equal(await settings.getGlobalSetting('smtp_pass'), 'Smtp-Geheim-1');
    assert.equal(
      await stumm(() => settings.getGlobalSetting('brickset_api_key')),
      null,
      'value readable in another column',
    );

    // Stored response of an idempotency key into the entry of another account.
    for (const uid of ids) assert.equal((await idem.begin(uid, 'k-1', 'abdruck')).kind, 'new');
    await idem.end(a, 'k-1', 200, '{"geheim":"a"}');
    await idem.end(b, 'k-1', 200, '{"geheim":"b"}');
    assert.deepEqual(await idem.begin(a, 'k-1', 'abdruck'), {
      kind: 'replay',
      status: 200,
      response: '{"geheim":"a"}',
    });
    await db.run(
      `UPDATE idempotency SET response = (SELECT response FROM idempotency WHERE user_id = $1 AND key = 'k-1')
                  WHERE user_id = $2 AND key = 'k-1'`,
      [a, b],
    );
    assert.equal((await stumm(() => idem.begin(b, 'k-1', 'abdruck'))).kind, 'not_replayable');

    // Voucher PDF of a into the folder of b.
    const found = path.join(files.VOUCHER_DIR, String(a), `${ga.id}.pdf`),
      db_ = path.join(files.VOUCHER_DIR, String(b), `${gb.id}.pdf`);
    await files.writeVoucherPdf(found, PDF);
    assert.ok((await files.readVoucherPdf(found)).equals(PDF), 'precondition: readable at its own place');
    fs.mkdirSync(path.dirname(db_), { recursive: true });
    fs.copyFileSync(found, db_);
    assert.equal(await stumm(() => files.readVoucherPdf(db_)), null, 'PDF readable at a foreign place');
  });

  await t.test('plain text and v1 are rejected on read', async () => {
    const k = g.context('probe', 1);
    assert.equal(await stumm(() => g.decrypt('klartext', k)), null);
    assert.equal(await stumm(() => g.decrypt(asV1('alt'), k)), null);
    assert.equal(g.readOldValue(asV1('alt'), k), 'alt', 'only the re-keying reads v1');
    await db.run("UPDATE global_settings SET value = 'eingeschleust' WHERE key = 'smtp_pass'");
    assert.equal(await stumm(() => settings.getGlobalSetting('smtp_pass')), null);
    const pdf = path.join(files.VOUCHER_DIR, String(a), 'klartext.pdf');
    fs.mkdirSync(path.dirname(pdf), { recursive: true });
    fs.writeFileSync(pdf, PDF);
    assert.equal(await stumm(() => files.readVoucherPdf(pdf)), null);
    fs.rmSync(pdf);
  });

  await t.test('a v1 legacy stock is re-encrypted at startup', async () => {
    await db.run('DELETE FROM vouchers WHERE user_id = ANY($1)', [ids]);
    await db.run('DELETE FROM second_factor WHERE user_id = ANY($1)', [ids]);
    fs.rmSync(files.VOUCHER_DIR, { recursive: true, force: true });
    // Number and PIN v1, as before the context; the CHECK of the table now requires v2.
    await db.run('ALTER TABLE vouchers DROP CONSTRAINT vouchers_number_encrypted');
    const nr = '5045076374450044444';
    const id = (
      await db.get(
        `INSERT INTO vouchers (user_id, number, number_search, pin, amount, currency)
      VALUES ($1, $2, $3, $4, 5, 'CHF') RETURNING id`,
        [a, asV1(nr), gr.numberSearch(a, nr), asV1('4444')],
      )
    ).id;
    await db.run(`ALTER TABLE vouchers ADD CONSTRAINT vouchers_number_encrypted
      CHECK (number LIKE 'v2:%' AND number_search IS NOT NULL) NOT VALID`);
    await db.run("UPDATE global_settings SET value = $1 WHERE key = 'smtp_pass'", [asV1('Smtp-Alt-2')]);
    const totp = zf.base32(crypto.randomBytes(20));
    await db.run('INSERT INTO second_factor (user_id, secret, active) VALUES ($1, $2, true)', [b, asV1(totp)]);
    const fingerprint = idem.fingerprint('PUT', '/api/v2/x', { previous: true });
    await db.run(
      `INSERT INTO idempotency (user_id, key, request, status, response) VALUES ($1, 'alt-1', $2, 200, $3)`,
      [a, fingerprint, asV1('{"alt":true}')],
    );
    const pdf = path.join(files.VOUCHER_DIR, String(a), `${id}.pdf`);
    fs.mkdirSync(path.dirname(pdf), { recursive: true });
    fs.writeFileSync(pdf, Buffer.concat([Buffer.from('BIENC1\n'), roh1(PDF)]));

    // A legacy stock does not carry the re-encryption marker yet (the test template does).
    await require('../helpers/sources').testArea('jobQueue').runState.deleteState('altbestand_v2');
    await _req('startup/database.js').prepareDatabase(testAccess(), require('../helpers/sources').testServices());

    const v = await db.get('SELECT number, pin FROM vouchers WHERE id = $1', [id]);
    assert.ok(v.number.startsWith('v2:') && v.pin.startsWith('v2:'), JSON.stringify(v));
    assert.deepEqual([(await gr.voucher(a, id)).number, await pinOf(a, id)], [nr, '4444']);
    assert.match((await db.get("SELECT value FROM global_settings WHERE key = 'smtp_pass'")).value, /^v2:/);
    assert.equal(await settings.getGlobalSetting('smtp_pass'), 'Smtp-Alt-2');
    assert.match((await db.get('SELECT secret FROM second_factor WHERE user_id = $1', [b])).secret, /^v2:/);
    assert.equal(await zf.checkCode(b, zf.hotp(zf.fromBase32(totp), zf.timeStep(Date.now()))), 'totp');
    assert.deepEqual(await idem.begin(a, 'alt-1', fingerprint), {
      kind: 'replay',
      status: 200,
      response: '{"alt":true}',
    });
    assert.equal(fs.readFileSync(pdf).subarray(0, 7).toString('latin1'), 'BIENC2\n');
    assert.ok((await files.readVoucherPdf(pdf)).equals(PDF));
  });
});
