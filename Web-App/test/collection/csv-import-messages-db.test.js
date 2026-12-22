/**
 * CSV import messages on the real API come as a code and in the requester's language: an empty file and
 * the row errors in the import state.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  in sets/service.ts again `throw new Meldung('Keine Datenzeilen in der
 *      Datei', 400)` → red: “empty CSV file: English and with a code”
 *   B  buildJobStatus() without translating the lines → red: “row errors in the import state in the reader's language”
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('CSV import messages', {
  concurrency: 1,
  timeout: 120_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `r16s_${process.pid}`,
    KIND = `${NAME}_kind`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, KIND]]);
  /** @param {string} n */
  const fresh = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, 'x', true, true) RETURNING id`,
        [n, `${n}@example.org`],
      )
    ).id;
  const uid = await fresh(NAME),
    kid = await fresh(KIND);
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [uid, kid]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, kid]]).catch(() => {});
    await db.run(`DELETE FROM rb_sets WHERE set_num = '99161-1'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @param {string} path
   * @param {{ language?: string, headers?: Record<string, string>, method?: string, body?: FormData }} [o]
   */
  const hole = async (path, o = {}) => {
    const r = await fetch(`${base}/api/v2${path}`, {
      ...o,
      headers: { 'Accept-Language': o.language || 'de', ...o.headers },
    });
    return { status: r.status, body: await r.json() };
  };

  await t.test('empty CSV file: English and with a code', async () => {
    for (const [language, text] of [
      ['en', 'The file has no data rows'],
      ['de', 'Keine Datenzeilen in der Datei'],
    ]) {
      const form = new FormData();
      form.append('file', new Blob(['set_number,quantity\n'], { type: 'text/csv' }), 'leer.csv');
      const r = await hole('/sets/import/csv', { method: 'POST', body: form, language });
      assert.deepEqual([r.status, r.body.code, r.body.error], [400, 'csv_no_data_rows', text]);
    }
  });

  await t.test("row errors in the import state in the reader's language", async () => {
    await db.run(
      `INSERT INTO import_status (user_id, status, total, done, results) VALUES ($1, 'done', 2, 2, $2::jsonb)
                  ON CONFLICT (user_id) DO UPDATE SET status = 'done', results = EXCLUDED.results`,
      [
        uid,
        JSON.stringify([
          { set_number: 'foo', success: false, code: 'set_number_invalid', error: 'Das ist keine Setnummer' },
          { set_number: '10294-1', success: true, action: 'updated', quantity: 1 },
        ]),
      ],
    );
    const en = await hole('/sets/import/csv/status', { language: 'en' });
    assert.equal(en.body.results[0].error, 'That is not a set number (letters and digits, e.g. 10294).');
    assert.deepEqual([en.body.ok, en.body.err], [1, 1]);
    const de = await hole('/sets/import/csv/status');
    assert.match(de.body.results[0].error, /^Das ist keine Setnummer \(Buchstaben/);
  });
});
