/**
 * The image proxy fetches any address of its host list; a guest of a share gets only the images its
 * share's answers named (src/shares/imageGrants.ts). Both images lie in the proxy cache, so the only
 * difference between them is the grant; the owner signed in still gets both.
 *
 * Counter-checks (measured 15.12.2026, each alone, then reverted):
 *   A  loginOrGuest() in routes/imgProxy.ts without `{ proxy: true }` → red: “a guest fetches only the
 *      images its share named” (the foreign image 200 instead of 403)
 *   B  grantImagesOnSend() not called in guestGuard() → red: the same test (the shown image 403)
 *   C  imageGrantKey() taking the proxy path as it stands instead of its `url` → red: the same test
 *      (the image named as proxy path 403)
 *   D  the CSP line in routes/imgProxy.ts removed → red: “a proxied image must not carry the app CSP”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');
const db = S.testData();

const sent = mailFake();
const P = process.pid;
const SET = `7${P % 100000}-1`;
// Brickset addresses: the proxy takes no set number from them, so nothing lands under images/sets.
const SHOWN = `https://images.brickset.com/sets/images/${SET}.jpg`;
const FOREIGN = `https://images.brickset.com/sets/images/9${P % 100000}-1.jpg`;

test('the image proxy for a guest', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { APP_ROOT } = _req('src/infra/appPaths.js');
  const { proxyCacheKey } = _req('src/images/images.js');
  const cacheDir = path.join(APP_ROOT, 'data', 'img_proxy_cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const files = [SHOWN, FOREIGN].flatMap(u => {
    const f = path.join(cacheDir, proxyCacheKey(u));
    fs.writeFileSync(f, Buffer.alloc(200, 7));
    fs.writeFileSync(`${f}.ct`, 'image/jpeg');
    return [f, `${f}.ct`];
  });
  const name = `gip_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const ownerId = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, [name, await ownerHash()])
  ).id;
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source) VALUES ($1, 'Probe', 2020, 10, 'api')
     ON CONFLICT (set_num) DO NOTHING`,
    [SET],
  );
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, $2)`, [ownerId, SET]);
  await db.run(
    `INSERT INTO set_catalog (set_number, image_url) VALUES ($1, $2)
     ON CONFLICT (set_number) DO UPDATE SET image_url = EXCLUDED.image_url, image_local = NULL`,
    [SET, SHOWN],
  );
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    for (const f of files) fs.rmSync(f, { force: true });
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    await db.run('DELETE FROM set_catalog WHERE set_number = $1', [SET]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num = $1', [SET]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    return { status: r.status, text, csp: r.headers.get('content-security-policy') };
  };
  /** @param {string} base @param {string} url */
  const proxy = (base, url, headers = {}) =>
    call(base, 'GET', `/api/v2/img-proxy?url=${encodeURIComponent(url)}`, undefined, headers);

  await freshInviteLimit(db);
  const email = `gip_${P}@example.org`;
  const created = await call(ownerSrv.base, 'POST', '/api/v2/shares', {
    password: OWNER_PASSWORD,
    email,
    invitee_name: 'Oma',
    views: ['sets'],
  });
  assert.equal(created.status, 200, created.text);
  const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec(sent.find(m => m.to === email).text)[1];
  assert.equal((await call(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
  const code = /\b(\d{8})\b/.exec([...sent].reverse().find(m => m.to === email && !/share#t=/.test(m.text)).text)[1];
  const confirmed = await call(guestSrv.base, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
  assert.equal(confirmed.status, 200, confirmed.text);
  const guest = { authorization: `Share ${JSON.parse(confirmed.text).guest_token}` };

  await t.test('a guest fetches only the images its share named', async () => {
    assert.equal((await proxy(guestSrv.base, SHOWN, guest)).status, 403, 'granted before any answer named it');
    const sets = await call(guestSrv.base, 'GET', '/api/v2/share/sets', undefined, guest);
    assert.equal(sets.status, 200, sets.text);
    assert.ok(sets.text.includes(SHOWN.replace(/\//g, '\\/')) || sets.text.includes(SHOWN), 'the set image not named');
    assert.equal((await proxy(guestSrv.base, SHOWN, guest)).status, 200, 'the named image');
    assert.equal((await proxy(guestSrv.base, FOREIGN, guest)).status, 403, 'an image no answer named');
    // As the web page asks: the proxy path itself in the response, fetched as it stands.
    const asPath = `/api/v2/img-proxy?url=${encodeURIComponent(FOREIGN)}`;
    await db.run('UPDATE set_catalog SET image_url = $2 WHERE set_number = $1', [SET, asPath]);
    await call(guestSrv.base, 'GET', '/api/v2/share/sets', undefined, guest);
    assert.equal((await proxy(guestSrv.base, FOREIGN, guest)).status, 200, 'the image named as proxy path');
  });

  await t.test('the owner signed in fetches any image of the host list', async () => {
    const other = `https://images.brickset.com/sets/images/8${P % 100000}-1.jpg`;
    const f = path.join(cacheDir, proxyCacheKey(other));
    fs.writeFileSync(f, Buffer.alloc(200, 7));
    fs.writeFileSync(`${f}.ct`, 'image/jpeg');
    files.push(f, `${f}.ct`);
    const r = await proxy(ownerSrv.base, other);
    assert.equal(r.status, 200);
    assert.equal(r.csp, "sandbox; default-src 'none'", 'a proxied image must not carry the app CSP');
  });
});
