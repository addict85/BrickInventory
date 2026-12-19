/**
 * A guest reads the building instructions of a shared set as the owner does (docs/sharing.md): the set
 * detail lists the catalog's instructions and then the owner's own (`manual`), the catalog's PDF comes
 * from …/instructions/:id, an own upload from …/uploads/:id, each only for a row of its own table and a
 * set the share shows, never without a guest session.
 *
 * Counter-checks (A–E seen red on 14.12.2026, F–K on 15.12.2026, each alone, then reverted):
 *   A  (old form, filter on is_manual) replaced by F
 *   B  guestInstructionFile() taking the set's first instruction instead of the one with the id → red:
 *      “a set the share does not show …” (the id of another set answers 200)
 *   C  in routes/api/shareGuest.ts the PDF route behind guestGuard() without the view `sets` → red:
 *      “a share without sets …” (404 instead of 403)
 *   D  `access: 'guest'` on the instructions route set to 'login' → red: every subtest that fetches
 *      a PDF (401 not_signed_in at the entrance)
 *   E  in src/shares/http/guestGuard.ts `continued` always false → red: “Range requests of the viewer
 *      do not draw …” (429 for the Range request)
 *   F  migration 0158 without its policy → red: “the set detail lists the catalog's instructions, then
 *      the owner's own” (the upload is missing) and “an own upload comes …” (404)
 *   G  in src/shares/views/views.ts guestFile() without `x.is_manual === manual` → red: “an upload of another
 *      account, …” (the catalog id on the uploads route answers 200) and “a set the share does not show …”
 *   H  guestFile() looking in all of the owner's sets instead of heldSet() → red: “an upload of another
 *      account, …” (the other set's upload answers 200)
 *   I  0158's policy as `row_security_share_owner(ARRAY['sets']) IS NOT NULL` and ownInstructions()
 *      without `user_id = ANY($1)` → red: “an upload of another account, …” (200); either alone stays green
 *   J  `access: 'guest'` on the uploads route set to 'login' → red: “an own upload comes …” (401)
 *   K  the uploads route behind guestGuard() without the view `sets` → red: “a share without sets …”
 *      (404 instead of 403)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'guest-instructions-'));
fs.writeFileSync(path.join(ROOT_DIR, 'package.json'), '{}');
process.env.APP_ROOT = ROOT_DIR;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const db = S.testData();
const { GUEST_BUDGET } = _req('src/shares/guestBudget.js');

const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');

const sent = mailFake();
const P = process.pid;
const SN = `8${P % 100000}-1`;
const FOREIGN = `9${P % 100000}-1`;
const OTHER = `7${P % 100000}-1`;
const INSTR = path.join(ROOT_DIR, 'data', 'instructions');
const UPLOADS = path.join(ROOT_DIR, 'data', 'uploads');
const PDF = `%PDF-1.4\n${'x'.repeat(4000)}\n%%EOF\n`;

test('building instructions for a guest', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `gi_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const ownerId = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, [name, await ownerHash()])
  ).id;
  const other = `gi_other_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [other]);
  const otherId = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [other]))
    .id;
  for (const [uid, sn] of [
    [ownerId, SN],
    [ownerId, OTHER],
    [otherId, SN],
  ]) {
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, $2)`, [uid, sn]);
    await db.run(`INSERT INTO set_acquisitions (user_id, set_number, currency) VALUES ($1, $2, 'CHF')`, [uid, sn]);
  }
  await db.run('DELETE FROM shared_instructions WHERE set_number = ANY($1)', [[SN, FOREIGN]]);
  /** @param {string} sn @param {string} url @param {string | null} file */
  const shared = async (sn, url, file) =>
    (
      await db.get(
        `INSERT INTO shared_instructions (set_number, url, description, local_path) VALUES ($1, $2, $3, $4) RETURNING id`,
        [sn, url, `Anleitung ${sn}`, file && `/data/instructions/${file}`],
      )
    ).id;
  const withFile = await shared(SN, 'https://example.org/a.pdf', `${SN}_1.pdf`);
  const withoutFile = await shared(SN, 'https://example.org/b', null);
  const foreign = await shared(FOREIGN, 'https://example.org/c.pdf', `${FOREIGN}_1.pdf`);
  /** An own upload with a file; its own sequence, so an id that is also a catalog id of the set is dropped
   * and drawn again: it would prove nothing on the wrong route.
   * @param {number} uid
   * @param {string} sn
   * @param {string} file
   */
  const ownUpload = async (uid, sn, file) => {
    const rel = `/data/uploads/${uid}/${file}`;
    for (;;) {
      const { id } = await db.get(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigene', $3) RETURNING id`,
        [uid, sn, rel],
      );
      if (id !== withFile && id !== withoutFile) {
        fs.mkdirSync(path.join(UPLOADS, String(uid)), { recursive: true });
        fs.writeFileSync(path.join(UPLOADS, String(uid), file), PDF);
        return id;
      }
      await db.run('DELETE FROM instructions WHERE id = $1', [id]);
    }
  };
  const upload = await ownUpload(ownerId, SN, 'eigene.pdf');
  const otherSetUpload = await ownUpload(ownerId, OTHER, 'andere.pdf');
  const foreignUpload = await ownUpload(otherId, SN, 'fremde.pdf');
  // A remembered link: no file, only its address.
  const link = (
    await db.get(
      `INSERT INTO instructions (user_id, set_number, url, description) VALUES ($1, $2, 'https://example.org/eigen', 'Link') RETURNING id`,
      [ownerId, SN],
    )
  ).id;
  fs.mkdirSync(INSTR, { recursive: true });
  fs.writeFileSync(path.join(INSTR, `${SN}_1.pdf`), PDF);
  fs.writeFileSync(path.join(INSTR, `${FOREIGN}_1.pdf`), PDF);

  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM shared_instructions WHERE set_number = ANY($1)', [[SN, FOREIGN]]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[ownerId, otherId]]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
    fs.rmSync(ROOT_DIR, { recursive: true, force: true });
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const json = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  /** A confirmed guest of a new share with `views`; returns its header and the share's id.
   * @param {string[]} views
   * @param {number} n
   */
  const guestOf = async (views, n) => {
    const email = `gi${n}_${P}@example.org`;
    await freshInviteLimit(db);
    const created = await json(ownerSrv.base, 'POST', '/api/v2/shares', {
      password: OWNER_PASSWORD,
      email,
      invitee_name: 'Oma',
      views,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec(sent.find(m => m.to === email).text)[1];
    assert.equal((await json(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
    const code = /\b(\d{8})\b/.exec([...sent].reverse().find(m => m.to === email && !/share#t=/.test(m.text)).text)[1];
    const confirmed = await json(guestSrv.base, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    return { share: created.body.share.id, auth: { authorization: `Share ${confirmed.body.guest_token}` } };
  };
  const setsGuest = await guestOf(['sets'], 1);
  /** @param {string} sn @param {string | number} id @param {Record<string, string>} [headers] */
  const pdf = (sn, id, headers = setsGuest.auth, kind = 'instructions') =>
    fetch(`${guestSrv.base}/api/v2/share/sets/${sn}/${kind}/${id}`, { headers });
  /** @param {string} sn @param {string | number} id @param {Record<string, string>} [headers] */
  const own = (sn, id, headers = setsGuest.auth) => pdf(sn, id, headers, 'uploads');

  await t.test("the set detail lists the catalog's instructions, then the owner's own", async () => {
    const r = await json(guestSrv.base, 'GET', `/api/v2/share/sets/${SN}`, undefined, setsGuest.auth);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    /** @type {[boolean, number, boolean, string][]} */
    const listed = r.body.instructions.map(
      (/** @type {{ has_file: boolean, id: number, manual: boolean, url: string }} */ i) => [
        i.manual,
        i.id,
        i.has_file,
        i.url,
      ],
    );
    assert.deepEqual(
      listed.map(i => i[0]),
      [false, false, true, true],
      "the catalog first, as in the owner's detail",
    );
    const catalog = listed.filter(i => !i[0]).sort((a, b) => a[1] - b[1]);
    assert.deepEqual(
      listed.filter(i => i[0]).sort((a, b) => a[1] - b[1]),
      [
        [true, upload, true, `/api/v2/share/sets/${SN}/uploads/${upload}`],
        [true, link, false, 'https://example.org/eigen'],
      ],
    );
    assert.deepEqual(catalog, [
      [false, withFile, true, 'https://example.org/a.pdf'],
      [false, withoutFile, false, 'https://example.org/b'],
    ]);
    assert.ok(!JSON.stringify(r.body).includes('/data/uploads'), "the owner's account folder leaked");
  });

  await t.test('an own upload comes from the uploads route, as an attachment that runs nothing', async () => {
    const r = await own(SN, upload);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), PDF);
    assert.match(r.headers.get('content-disposition') ?? '', /^attachment/);
    assert.match(r.headers.get('content-security-policy') ?? '', /sandbox/);
  });

  await t.test('an upload of another account, of another set, a catalog id or a link is 404 there', async () => {
    assert.equal((await own(SN, foreignUpload)).status, 404, 'another account');
    assert.equal((await own(SN, otherSetUpload)).status, 404, 'another set');
    assert.equal((await own(SN, withFile)).status, 404, 'a catalog id');
    assert.equal((await own(SN, link)).status, 404, 'a link without file');
  });

  await t.test('the PDF comes whole and in Range requests, as an attachment that runs nothing', async () => {
    const whole = await pdf(SN, withFile);
    assert.equal(whole.status, 200);
    assert.equal(await whole.text(), PDF);
    assert.match(whole.headers.get('content-disposition') ?? '', /^attachment/);
    assert.match(whole.headers.get('content-security-policy') ?? '', /sandbox/);
    const part = await pdf(SN, withFile, { ...setsGuest.auth, Range: 'bytes=0-99' });
    assert.equal(part.status, 206);
    assert.equal((await part.text()).length, 100);
  });

  await t.test('a set the share does not show, an upload or an instruction without file is 404', async () => {
    assert.equal((await pdf(FOREIGN, foreign)).status, 404, 'the foreign set');
    assert.equal((await pdf(SN, foreign)).status, 404, 'the id of another set');
    assert.equal((await pdf(SN, withoutFile)).status, 404, 'no file yet');
    assert.equal((await pdf(SN, upload)).status, 404, 'the upload');
  });

  await t.test('a share without sets is 403, without a guest session 401', async () => {
    const partsGuest = await guestOf(['parts'], 2);
    for (const r of [
      await json(guestSrv.base, 'GET', `/api/v2/share/sets/${SN}`, undefined, partsGuest.auth),
      await json(guestSrv.base, 'GET', `/api/v2/share/sets/${SN}/instructions/${withFile}`, undefined, partsGuest.auth),
      await json(guestSrv.base, 'GET', `/api/v2/share/sets/${SN}/uploads/${upload}`, undefined, partsGuest.auth),
    ])
      assert.deepEqual([r.status, r.body?.code], [403, 'share_view_not_allowed']);
    assert.equal((await pdf(SN, withFile, { authorization: '' })).status, 401);
    assert.equal((await own(SN, upload, { authorization: '' })).status, 401);
  });

  await t.test('Range requests of the viewer do not draw from the share budget', async () => {
    await db.run(
      `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (key) DO UPDATE SET count = $2, first_at = NOW(), last_at = NOW()`,
      [`share-api|${setsGuest.share}`, GUEST_BUDGET],
    );
    assert.equal((await pdf(SN, withFile)).status, 429, 'the first fetch counts');
    assert.equal((await pdf(SN, withFile, { ...setsGuest.auth, Range: 'bytes=100-199' })).status, 206);
    await db.run('DELETE FROM rate_limit_attempts WHERE key = $1', [`share-api|${setsGuest.share}`]);
  });
});
