/**
 * Forms with a file have limits beyond the file size: one file,
 * at most 20 fields of 64 KB each. Without them multer took arbitrarily many fields
 * of 1 MB each and arbitrarily many files into memory.
 *
 * Counter-check (measured 01.11.2026): `...FORM_LIMITS` removed from all multer
 * calls → red: “too many fields …” (settings import with 30
 * fields 200, voucher PDF with a 100 KB field 422 from the PDF check).
 * Counter-checks (each alone):
 *   B  FORM_BROKEN emptied → red: “a form that breaks off or is none is 400” (500)
 *   C  '22021' and '22P05' out of DB_RULES → red: “a binary file as a list is 400” (500)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

test('limits for forms with a file', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `formular_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const file = () => new Blob([JSON.stringify({ user_settings: { currency: 'CHF' } })], { type: 'application/json' });
  /** @param {string} path @param {FormData} fd */
  const send = async (path, fd) => {
    const r = await fetch(base + path, { method: 'POST', body: fd });
    return [r.status, (await r.json()).code ?? null];
  };

  await t.test('precondition: the settings import accepts an ordinary form', async () => {
    const fd = new FormData();
    fd.append('file', file(), 'e.json');
    assert.deepEqual(await send('/api/v2/settings/import', fd), [200, null]);
  });

  await t.test('too many fields, fields too large, two files: 400', async () => {
    const many = new FormData();
    for (let i = 0; i < 30; i++) many.append(`f${i}`, 'x');
    many.append('file', file(), 'e.json');
    const large = new FormData();
    large.append('notiz', 'x'.repeat(100 * 1024));
    large.append('file', new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }), 'g.pdf');
    const two = new FormData();
    two.append('file', file(), 'e.json');
    two.append('file', file(), 'f.json');
    assert.deepEqual(
      [
        await send('/api/v2/settings/import', many),
        await send('/api/v2/vouchers/pdf', large),
        await send('/api/v2/settings/import', two),
      ],
      [
        [400, 'upload_invalid'],
        [400, 'upload_invalid'],
        [400, 'upload_invalid'],
      ],
    );
  });

  await t.test('a form that breaks off or is none is 400', async () => {
    const head = '--a\r\nContent-Disposition: form-data; name="file"; filename="x.csv"\r\n\r\nabc';
    /** @type {[string, string][]} */
    const forms = [
      ['multipart/form-data', 'x'],
      ['multipart/form-data; boundary=a', 'x'],
      ['multipart/form-data; boundary=a', head],
      ['multipart/form-data; boundary=a', '--a\r\nfoo\r\n\r\nabc\r\n--a--\r\n'],
    ];
    for (const path of ['/api/v2/sets/import/csv', '/api/v2/settings/import'])
      for (const [type, body] of forms) {
        const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': type }, body });
        assert.deepEqual([r.status, (await r.json()).code], [400, 'upload_invalid'], `${path} ${type} ${body}`);
      }
  });

  await t.test('a binary file as a list is 400', async () => {
    const fd = new FormData();
    fd.append('file', new Blob(['set_number,quantity\n10\u00001-1,1\n']), 'x.csv');
    assert.equal((await send('/api/v2/sets/import/csv?check=0', fd))[0], 400);
  });
});
