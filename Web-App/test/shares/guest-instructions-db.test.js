/**
 * A guest reads the building instructions of a shared set as the owner does (docs/sharing.md): the set
 * detail lists the catalog's instructions, and the PDF comes from the guest route, for a set the share
 * shows only, never an owner's own upload, never without a guest session.
 *
 * Counter-checks (seen red on 14.12.2026, each alone, then reverted):
 *   A  in db/base.sql a policy share_read on `instructions` for the view `sets`, and in src/shares/views.ts
 *      catalogInstructions() without the filter on is_manual → red: “the set detail lists the catalog's
 *      instructions …” (the upload stands in the list; with the policy alone it stays green)
 *   B  guestInstructionFile() taking the set's first instruction instead of the one with the id → red:
 *      “a set the share does not show …” (the id of another set answers 200)
 *   C  in routes/api/shareGuest.ts the PDF route behind guestGuard() without the view `sets` → red:
 *      “a share without sets …” (404 instead of 403)
 *   D  GUEST_DETAIL in src/account/http/inbox.ts without instructions/… → red: every subtest that fetches
 *      a PDF (401 not_signed_in at the entrance)
 *   E  in src/shares/http/guestGuard.ts `continued` always false → red: “Range requests of the viewer
 *      do not draw …” (429 for the Range request)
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

const sent = mailFake();
const P = process.pid;
const SN = `8${P % 100000}-1`;
const FOREIGN = `9${P % 100000}-1`;
const INSTR = path.join(ROOT_DIR, 'data', 'instructions');
const PDF = `%PDF-1.4\n${'x'.repeat(4000)}\n%%EOF\n`;

test('building instructions for a guest', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `gi_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const ownerId = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name]))
    .id;
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, $2)`, [ownerId, SN]);
  await db.run(`INSERT INTO set_acquisitions (user_id, set_number, currency) VALUES ($1, $2, 'CHF')`, [ownerId, SN]);
  await db.run('DELETE FROM shared_instructions WHERE set_number = ANY($1)', [[SN, FOREIGN]]);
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
  // Its own sequence: an upload whose id is also a catalog id of the set would prove nothing.
  let upload = 0;
  for (let n = 0; !upload || upload === withFile || upload === withoutFile; n++)
    upload = (
      await db.get(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigene', $3) RETURNING id`,
        [ownerId, SN, `/data/uploads/${ownerId}/eigene-${n}.pdf`],
      )
    ).id;
  fs.mkdirSync(INSTR, { recursive: true });
  fs.writeFileSync(path.join(INSTR, `${SN}_1.pdf`), PDF);
  fs.writeFileSync(path.join(INSTR, `${FOREIGN}_1.pdf`), PDF);

  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM shared_instructions WHERE set_number = ANY($1)', [[SN, FOREIGN]]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
    fs.rmSync(ROOT_DIR, { recursive: true, force: true });
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  const json = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  /** A confirmed guest of a new share with `views`; returns its header and the share's id. */
  const guestOf = async (views, n) => {
    const email = `gi${n}_${P}@example.org`;
    const created = await json(ownerSrv.base, 'POST', '/api/v2/shares', { email, invitee_name: 'Oma', views });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec(sent.find(m => m.to === email).text)[1];
    assert.equal((await json(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
    const code = /\b(\d{8})\b/.exec([...sent].reverse().find(m => m.to === email && !/share#t=/.test(m.text)).text)[1];
    const confirmed = await json(guestSrv.base, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    return { share: created.body.share.id, auth: { authorization: `Share ${confirmed.body.guest_token}` } };
  };
  const setsGuest = await guestOf(['sets'], 1);
  const pdf = (sn, id, headers = setsGuest.auth) =>
    fetch(`${guestSrv.base}/api/v2/share/sets/${sn}/instructions/${id}`, { headers });

  await t.test("the set detail lists the catalog's instructions, not the owner's upload", async () => {
    const r = await json(guestSrv.base, 'GET', `/api/v2/share/sets/${SN}`, undefined, setsGuest.auth);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const listed = r.body.instructions.map(i => [i.id, i.has_file, i.url]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(listed, [
      [withFile, true, 'https://example.org/a.pdf'],
      [withoutFile, false, 'https://example.org/b'],
    ]);
    assert.ok(!JSON.stringify(r.body).includes('uploads'), 'an upload of the owner leaked');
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
    ])
      assert.deepEqual([r.status, r.body?.code], [403, 'share_view_not_allowed']);
    assert.equal((await pdf(SN, withFile, { authorization: '' })).status, 401);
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
