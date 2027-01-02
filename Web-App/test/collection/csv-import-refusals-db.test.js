/**
 * What a CSV import cannot read, it says: an unreadable quantity, colour or set number and a purchase date to come
 * are errors of their row, a file of another import is refused whole, and a column nobody reads is named.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  csvDateOf() takes every readable day → red: “a day to come …”
 *   B  csvSharedInput() passes the quantity on as it is → red: “an unreadable quantity or colour …”
 *   C  importWantedItem() does not check the set number → red: “no set number, no entry …”
 *   D  refuseOtherFile() refuses nothing → red: “a file of another import …”
 *   E  readColumns() names nothing → red: “columns nobody reads …”
 *   F  csvColor() passes the colour on as it is → red: “an unreadable quantity or colour …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { importWorker } = require('../helpers/jobs');
const db = S.testData();

test('what a CSV import refuses', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  importWorker(t, _req);
  S.testSources(t, {
    lookupPart: async () => /** @type {null} */ (null),
    getMinifigInfo: async () => /** @type {null} */ (null),
    bricklinkRequest: async () => ({ avg_price: '0', qty_avg_price: '0', total_quantity: '0' }),
  });
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash, is_active) VALUES ($1, 'x', true) RETURNING id`, [
      `csv_refusals_${process.pid}`,
    ])
  ).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'en')`, [uid]);
  const { runImport } = _req('src/collection/importJobs.js');
  const { readColumns } = _req('src/contract/csvColumns.js');
  /** @param {string} source @param {string} text @returns {Promise<any>} */
  const bring = (source, text) =>
    S.asAccount(uid, () =>
      runImport(uid, source, {
        text,
        ...(source === 'wanted_csv' ? { owner: uid } : {}),
        ...(source === 'alerts_csv' ? { currency: 'EUR' } : {}),
      }),
    );
  /** @param {any} r */
  const reasons = r => r.results.map((/** @type {any} */ x) => x.error ?? x.action);
  /** @param {number} days */
  const inDays = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  await t.test('a day to come is refused, today is not', async () => {
    const ahead = inDays(2);
    const r = await bring(
      'parts_csv',
      `part_number,color_id,unit_price,acquired_at\nrfp1,5,1.00,${ahead}\nrfp2,5,1.00,${inDays(0)}\n`,
    );
    assert.deepEqual(reasons(r), [`Date "${ahead}" is in the future`, 'added']);
    assert.equal(r.errors, 1);
  });

  await t.test('an unreadable quantity or colour is an error of its row', async () => {
    const parts = await bring('parts_csv', 'part_number,color_id,quantity\nrfp3,5,abc\nrfp4,red,1\nrfp5,,\n');
    assert.deepEqual(reasons(parts), ['Quantity "abc" is invalid', 'Color ID "red" is not a number', 'added']);
    const figs = await bring('minifigs_csv', 'fig_number,quantity\nfig-rf1,-2\n');
    assert.deepEqual(reasons(figs), ['Quantity "-2" is invalid']);
    assert.deepEqual(
      await db.all('SELECT part_number, quantity FROM part_acquisitions WHERE user_id = $1 AND part_number > $2', [
        uid,
        'rfp2',
      ]),
      [{ part_number: 'rfp5', quantity: 1 }],
    );
  });

  await t.test('no set number, no entry on the wanted list and no alert', async () => {
    const no = 'That is not a set number (letters and digits, e.g. 10294).';
    assert.deepEqual(reasons(await bring('wanted_csv', 'set_number\nabc def\n10294\n')), [no, 'added']);
    assert.deepEqual(reasons(await bring('alerts_csv', 'set_number,direction,threshold\nabc,below,5\n')), [no]);
  });

  await t.test('a file of another import is refused whole', async () => {
    for (const [source, text, column] of [
      ['minifigs_csv', 'part_number,color_id,quantity\n3001,5,1\n', 'part_number'],
      ['wanted_csv', 'Teilenummer;Farb-ID\n3001;5\n', 'Teilenummer'],
      ['parts_csv', 'set_number,quantity\n10294-1,1\n', 'set_number'],
      ['alerts_csv', 'fig_num,quantity\nfig-000001,1\n', 'fig_num'],
    ]) {
      await assert.rejects(
        bring(String(source), String(text)),
        (/** @type {any} */ e) => e.code === 'csv_wrong_file' && e.vars.column === column,
        source,
      );
    }
    const { setCsvRows } = _req('src/sets/csvImport/csvImport.js');
    await assert.rejects(setCsvRows('part_number,quantity\n3001,1\n', new Date()), { code: 'csv_wrong_file' });
  });

  await t.test('columns nobody reads are named, and so is a first column without a name', async () => {
    const r = await bring('parts_csv', 'part_number,color_id,purchase_price,quantity\nrfp6,5,4.50,1\n');
    assert.equal(r.added, 1);
    assert.equal(r.skipped_hint, 'Columns not read: purchase_price');
    assert.match(
      (await bring('wanted_csv', '10295-1\n10296-1\n')).skipped_hint,
      /^The column "10295-1" was read as the numbers/,
    );
  });

  await t.test('the headers of the own exports are all read', async () => {
    const { inventoryCsv } = require('../helpers/inventory');
    const headers = {
      parts: await inventoryCsv('partsCsvChunks', uid),
      minifigs: await inventoryCsv('minifigsCsvChunks', uid),
      wanted: 'set_number,condition,created_at\r\n',
      alerts: 'set_number,condition,direction,threshold,currency_code\r\n',
    };
    for (const [file, text] of Object.entries(headers)) {
      const names = (text.split('\r\n')[0] ?? '').split(',');
      assert.equal(readColumns(names, file)('en'), null, file);
    }
  });
});
