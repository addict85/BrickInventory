/**
 * The voucher number lies encrypted in the database: after creation
 * in no column in plain text, readable via the API as before, duplicates detected via
 * the HMAC in nummer_suche. PDF, export and import carry the number
 * on, and a legacy stock from the time before is re-encrypted at startup,
 * including the backup copy that the migration creates.
 *
 * Counter-checks (measured on 01.11.2026):
 *   A  the number written unencrypted in createVoucher → red:
 *      “after creation …” (500: the CHECK of the migration refuses)
 *   B  like A and additionally the CHECK removed from 0087 → red: “after
 *      creation …” (the number stands in the row)
 *   C  numberColumns() without the account in the HMAC → red: “duplicates …” (two
 *      accounts, the same search value)
 *   D  reencryptNumbers() left out in prepareDatabase() →
 *      red: “a legacy stock …”
 *   E  reencryptCopies() left out → red: “a legacy stock …” (the
 *      copy vor_migration_* carries the number in plain text)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 *
 * @superuser
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDFKit = require('pdfkit');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATA_KEY = crypto.randomBytes(32).toString('base64');
// Before loading: appPaths computes DATA_DIR from APP_ROOT when reading in.
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'gutscheinnummer-'));
fs.mkdirSync(path.join(SANDBOX, 'data'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, 'package.json'), '{"name":"sandkasten"}');
process.env.APP_ROOT = SANDBOX;

const { buildAndRequire, testData, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const gr = {
  ..._req('src/vouchers/repository/vouchers.js'),
  ...require('../helpers/sources').testArea('vouchers').vouchers,
};
/** The format before the context: v1, AES-GCM with the raw key, without AAD.
 * @param {string} plain
 */
function asV1(plain) {
  const iv = crypto.randomBytes(12),
    c = crypto.createCipheriv('aes-256-gcm', Buffer.from(String(process.env.DATA_KEY), 'base64'), iv);
  const d = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
}
const g = _req('src/infra/secret.js');

const PASS = 'Nummer-Passwort-1';
const NR1 = '5045076374451234567',
  NR2 = '5045076374459876543',
  NR3 = '5045076374450246802';

/** @param {string} number @param {string} pin @param {string} amount */
function buildVoucher(number, pin, amount) {
  return new Promise(done => {
    const d = new PDFKit({ size: 'A4' });
    /** @type {Buffer[]} */
    const s = [];
    d.on('data', (/** @type {Buffer} */ c) => s.push(c));
    d.on('end', () => done(Buffer.concat(s)));
    d.fontSize(14).text(`Ihre LEGO-Geschenkkarte im Wert von ${amount} CHF:`, 60, 100);
    d.fontSize(12).text(number, 60, 140).text(`PIN: ${pin}`, 60, 170);
    d.end();
  });
}

/** @param {number} id */
const rowAsText = async id => (await db.get('SELECT v::text AS t FROM vouchers v WHERE id = $1', [id])).t;

test('voucher number encrypted', { concurrency: 1 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }
  const hash = require('bcryptjs').hashSync(PASS, 4);
  await db.run(`INSERT INTO users (username, password_hash) VALUES ('haupt', $1), ('fremd', $1)`, [hash]);
  const MAIN = (await db.get(`SELECT id FROM users WHERE username = 'haupt'`)).id;
  const FOREIGN = (await db.get(`SELECT id FROM users WHERE username = 'fremd'`)).id;
  t.after(async () => {
    await db.pool.end().catch(() => {});
    fs.rmSync(SANDBOX, { recursive: true, force: true });
  });

  const main = testServer(_req, { session: { userId: MAIN }, t });
  const foreign = testServer(_req, { session: { userId: FOREIGN }, t });
  /**
   * @param {import('../helpers/server').TestServer} srv
   * @param {string} method
   * @param {string} route
   * @param {unknown} [body]
   */
  const callFn = async (srv, method, route, body) => {
    const r = await fetch(`${srv.base}/api/v2${route}`, {
      method: method,
      ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  };
  /** Number and PIN via the confirmed path; the list only shows the mask.
   * @param {import('../helpers/server').TestServer} srv
   * @param {number} id
   */
  const plaintext = async (srv, id) => {
    const k = await callFn(srv, 'POST', `/vouchers/${id}/plaintext`, { password: PASS });
    assert.equal(k.status, 200, JSON.stringify(k.body));
    return [k.body.number, k.body.pin];
  };
  /** @type {number} */
  let id1;

  await t.test('after creation the number is in no column in plain text', async () => {
    const r = await callFn(main, 'POST', '/vouchers', { number: NR1, pin: '2468', amount: 50, currency: 'CHF' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.voucher.number, '…' + NR1.slice(-4), 'only the end to the outside');
    id1 = r.body.voucher.id;
    assert.deepEqual(await plaintext(main, id1), [NR1, '2468'], 'the owner reads the number confirmed');
    const row = await rowAsText(id1);
    assert.ok(!row.includes(NR1) && !row.includes(NR1.slice(-6)), row);
    const raw = await db.get('SELECT number, number_search FROM vouchers WHERE id = $1', [id1]);
    assert.ok(raw.number.startsWith('v2:'), raw.number);
    assert.match(raw.number_search, /^[0-9a-f]{64}$/);
  });

  await t.test('read and change', async () => {
    const list = await callFn(main, 'GET', '/vouchers');
    assert.deepEqual(
      list.body.vouchers.map((/** @type {{ id: unknown, number: unknown, pin: unknown }} */ v) => [
        v.id,
        v.number,
        v.pin,
      ]),
      [[id1, '…' + NR1.slice(-4), '•••']],
    );
    const search = (await db.get('SELECT number_search FROM vouchers WHERE id = $1', [id1])).number_search;
    const r = await callFn(main, 'PUT', `/vouchers/${id1}`, { number: NR2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await plaintext(main, id1))[0], NR2);
    const row = await rowAsText(id1);
    assert.ok(!row.includes(NR2) && !row.includes(NR1), row);
    assert.notEqual((await db.get('SELECT number_search FROM vouchers WHERE id = $1', [id1])).number_search, search);
    // Only the amount: the number comes decrypted from the row and goes back encrypted.
    const b = await callFn(main, 'PUT', `/vouchers/${id1}`, { amount: 40 });
    assert.deepEqual([b.status, (await plaintext(main, id1))[0], b.body.voucher.amount], [200, NR2, 40]);
    assert.ok(!(await rowAsText(id1)).includes(NR2));
  });

  await t.test('duplicates are detected, per account', async () => {
    const twice = await callFn(main, 'POST', '/vouchers', { number: NR2, amount: 10 });
    assert.deepEqual([twice.status, twice.body.code], [409, 'voucher_exists']);
    const secondOne = await callFn(main, 'POST', '/vouchers', { number: NR3, amount: 10 });
    assert.equal(secondOne.status, 200);
    const renamedOne = await callFn(main, 'PUT', `/vouchers/${secondOne.body.voucher.id}`, { number: NR2 });
    assert.deepEqual([renamedOne.status, renamedOne.body.code], [409, 'voucher_exists']);
    const otherAccount = await callFn(foreign, 'POST', '/vouchers', { number: NR2, amount: 10 });
    assert.equal(otherAccount.status, 200, 'the same card in another account is allowed');
    const searchValues = await db.all('SELECT DISTINCT number_search FROM vouchers WHERE id = ANY($1)', [
      [id1, otherAccount.body.voucher.id],
    ]);
    assert.equal(
      searchValues.length,
      2,
      'the same search value in two accounts would reveal that they hold the same card',
    );
  });

  await t.test('PDF, export and import carry the number', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([await buildVoucher(NR1, '1357', '25')], { type: 'application/pdf' }), 'g.pdf');
    const r = await fetch(`${main.base}/api/v2/vouchers/pdf`, { method: 'POST', body: fd });
    const b = await r.json();
    assert.equal(r.status, 200, JSON.stringify(b));
    assert.deepEqual([(await plaintext(main, b.voucher.id))[0], b.voucher.has_pdf], [NR1, true]);
    assert.ok(!(await rowAsText(b.voucher.id)).includes(NR1));
    /** @param {string} route */
    const ticket = async route => (await callFn(main, 'POST', route, { password: PASS })).body.ticket;
    const file = await fetch(
      `${main.base}/api/v2/vouchers/${b.voucher.id}/pdf?download=1&ticket=${await ticket(`/vouchers/${b.voucher.id}/pdf-grant`)}`,
    );
    await file.arrayBuffer();
    assert.equal(
      file.headers.get('content-disposition'),
      `attachment; filename="gutschein-${b.voucher.id}.pdf"`,
      'the number is not in the file name',
    );

    const ex = await fetch(
      `${main.base}/api/v2/vouchers/export/pdf?ticket=${await ticket('/vouchers/export/pdf-grant')}`,
    );
    assert.equal(ex.status, 200);
    const pdf = Buffer.from(await ex.arrayBuffer());
    const { readPageByPage } = _req('src/vouchers/pdfExport.js');
    assert.deepEqual(
      (await readPageByPage(pdf)).map((/** @type {{ number: unknown }} */ w) => w.number).sort(),
      [NR1, NR2, NR3].sort(),
    );

    await db.run('DELETE FROM vouchers WHERE user_id = $1', [MAIN]);
    const within = new FormData();
    within.append('file', new Blob([pdf], { type: 'application/pdf' }), 'alle.pdf');
    const imp = await (await fetch(`${main.base}/api/v2/vouchers/pdf`, { method: 'POST', body: within })).json();
    assert.deepEqual([imp.multiple.added, imp.multiple.errors], [3, 0], JSON.stringify(imp));
    const list = await callFn(main, 'GET', '/vouchers');
    const numbers = [];
    for (const v of list.body.vouchers) numbers.push((await plaintext(main, v.id))[0]);
    assert.deepEqual(numbers.sort(), [NR1, NR2, NR3].sort());
    for (const v of list.body.vouchers) assert.ok(!(await rowAsText(v.id)).includes((await plaintext(main, v.id))[0]));
    const again = new FormData();
    again.append('file', new Blob([pdf], { type: 'application/pdf' }), 'alle.pdf');
    const secondTry = await (await fetch(`${main.base}/api/v2/vouchers/pdf`, { method: 'POST', body: again })).json();
    assert.deepEqual(
      [secondTry.multiple.added, secondTry.multiple.updated],
      [0, 3],
      'the second import recognises the cards again',
    );
  });

  await t.test('a legacy stock is re-encrypted at startup, including a backup copy', async () => {
    // The state before 0087: number in plain text, unique via (user_id, number).
    await db.run('DELETE FROM vouchers');
    // The unique index on number_search (0138) goes with the column.
    await db.run(`ALTER TABLE vouchers DROP CONSTRAINT vouchers_number_encrypted, DROP COLUMN number_search,
      ADD CONSTRAINT vouchers_user_id_number_key UNIQUE (user_id, number)`);
    await db.run(
      `DELETE FROM schema_migrations WHERE name IN ('0087-gutscheinnummer-verschluesselt.sql', '0088-geheimnisse-mit-kontext.sql')`,
    );
    const previous = [
      [MAIN, NR1, '1357'],
      [FOREIGN, NR1, null],
      [MAIN, NR3, asV1('8642')],
    ];
    const ids = [];
    for (const [uid, nr, pin] of previous)
      ids.push(
        (
          await db.get(
            `INSERT INTO vouchers (user_id, number, pin, amount, currency)
      VALUES ($1, $2, $3, 10, 'CHF') RETURNING id`,
            [uid, nr, pin],
          )
        ).id,
      );

    // 0087 still creates the column under its old name; 0124 (applied
    // long ago) would otherwise have renamed it right afterwards, as with a
    // real order of the migrations.
    await testAccess().initSchemaOnce();
    await db.run('ALTER TABLE vouchers RENAME COLUMN nummer_suche TO number_search');
    await _req('startup/database.js').legacyStockUpgrade(require('../helpers/sources').testServices());

    assert.ok(await db.get(`SELECT 1 FROM schema_migrations WHERE name = '0087-gutscheinnummer-verschluesselt.sql'`));
    const lines = await db.all(
      'SELECT id, user_id, number, number_search FROM vouchers WHERE id = ANY($1) ORDER BY id',
      [ids],
    );
    assert.deepEqual(
      lines.map(row => g.decrypt(row.number, gr.numberContext(row.user_id, row.id))),
      [NR1, NR1, NR3],
    );
    for (const row of lines) {
      assert.ok(row.number.startsWith('v2:') && row.number_search, JSON.stringify(row));
      assert.ok(
        !(await rowAsText(row.id)).includes(NR1.slice(-6)) && !(await rowAsText(row.id)).includes(NR3.slice(-6)),
      );
    }
    assert.notEqual(lines[0].number_search, lines[1].number_search);
    const list = await callFn(main, 'GET', '/vouchers');
    const values = [];
    for (const v of list.body.vouchers) values.push(await plaintext(main, v.id));
    assert.deepEqual(
      values.sort(),
      [
        [NR1, '1357'],
        [NR3, '8642'],
      ].sort(),
    );
    assert.equal(
      (await callFn(main, 'POST', '/vouchers', { number: NR1, amount: 5 })).status,
      409,
      'a re-keyed number counts for the duplicate check',
    );
    const plain = await db
      .run(`INSERT INTO vouchers (user_id, number, amount, currency) VALUES ($1, '123456789', 1, 'CHF')`, [MAIN])
      .then(
        () => /** @type {null} */ (null),
        e => e.code,
      );
    assert.equal(plain, '23514', 'the database no longer accepts a number in plain text');

    const copy = (
      await db.get(`SELECT nspname FROM pg_namespace WHERE nspname ~ '^pre_migration_[0-9]+$'
      ORDER BY nspname DESC LIMIT 1`)
    ).nspname;
    const secured = await db.all(
      `SELECT id, user_id, number, pin FROM ${copy}.vouchers WHERE id = ANY($1) ORDER BY id`,
      [ids],
    );
    assert.equal(secured.length, 3, `the copy ${copy} does not have the vouchers`);
    for (const row of secured)
      assert.ok(row.number.startsWith('v2:') && (row.pin === null || row.pin.startsWith('v2:')), JSON.stringify(row));
    assert.deepEqual(
      secured.map(row => g.decrypt(row.number, gr.numberContext(row.user_id, row.id))),
      [NR1, NR1, NR3],
      'with the key the copy stays readable',
    );

    const gs = require('../helpers/sources').testArea('vouchers').vouchers;
    assert.equal((await gs.reencryptNumbers()) + (await gs.reencryptCopies()), 0, 'a second start changes nothing');
  });
});
