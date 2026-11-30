/**
 * Failed logins, locks and wrong codes each leave a
 * warning line (JSON on stderr and in app_logs), without password, code or the
 * entered name. If an account reaches the lock, the owner gets
 * a mail at most once a day.
 *
 * Counter-checks (measured 04.11.2026, each on its own):
 *   A  reportLoginEvent() removed in fehlversuch() → red: “an unknown
 *      name …”, “wrong password …”, “a wrong code …”
 *   B  the line at loginAllowed() removed → red: “the lock is in the log”
 *   C  reportLoginEvent() removed in braked() (passwordConfirmation) →
 *      red: “a wrong setup code …”, “the line ends up in app_logs”
 *      (re-measured 26.11.2026 on the setup confirmation, the only braked code left)
 *   D  the mail removed in fehlversuch() → red: “wrong password …” (no
 *      mail), “the mail at most once a day”
 *   E  accountThrottled() before the mail removed → red: “the mail at most once a day”
 *   F  `name` passed along in reportLoginEvent() → red: “an unknown name …”
 * Counter-checks round 17 (measured 05.11.2026, each on its own):
 *   G  accountKey() again returns the plaintext for unknown names →
 *      red: “an unknown name is only stored as an HMAC …” (part 1)
 *   H  reportLogin() removed in checkCredentials() → red: “a
 *      successful login …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const S = require('./helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const { testServer } = require('./helpers/server');

const mails = [];
require('./helpers/sources').replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (an, _name, kind) => {
    mails.push({ an, kind });
    return { success: true };
  },
});

const db = S.testData();
const zf = _req('src/factors/secondFactor.js');
const log = _req('src/infra/log.js');
const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const P = process.pid,
  PASS = 'Protokoll-Passwort-1',
  WRONG = 'Geheim-Falsch-987';

test('login events in the log', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `prot_${P}`,
    FACTOR = `prot_zf_${P}`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, FACTOR]]);
  const account = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
      )
    ).id;
  const uid = await account(NAME),
    zfId = await account(FACTOR);
  const g = await zf.beginSetup(zfId);
  assert.ok(await zf.confirmSetup(zfId, zf.hotp(zf.fromBase32(g), zf.timeStep())), 'Precondition: factor active');
  const emptyCounter = () =>
    db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%' OR key LIKE 'sperr-hinweis%' OR key LIKE $1`, [
      `%-bestaetigen|${uid}|%`,
    ]);
  await emptyCounter();

  const lines = [],
    infos = [];
  const back = log.installLog({
    out: z => infos.push(z),
    err: z => lines.push(z),
    now: () => Date.now(),
  });
  // The login events still go through console in src/account; server.ts forwards it the same way.
  const unforward = log.forwardConsole();
  log.logToDatabase(db.pool);
  t.after(async () => {
    unforward();
    back();
    await emptyCounter();
    await db
      .run(`DELETE FROM app_logs WHERE message LIKE $1 OR (message LIKE '%[anmeldung]%' AND message ~ $2)`, [
        `%prot-test-${P}%`,
        `"konto":(${uid}|${zfId})\\M`,
      ])
      .catch(() => {});
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, FACTOR]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  const callFn = (route, body) =>
    fetch(`${base}/api/v2/auth${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.status);
  const signIn = (username, password, code) =>
    callFn('/login', { username, password, without_token: true, ...(code ? { code } : {}) });
  /** The warning lines of an event as parsed JSON. */
  const eventList = kind => lines.map(z => JSON.parse(z)).filter(z => z.kontext?.ereignis === kind);
  const waitOnMails = async n => {
    for (let i = 0; i < 60 && mails.length < n; i++) await new Promise(r => setTimeout(r, 25));
  };

  await t.test('an unknown name: line without name and password', async () => {
    assert.equal(await signIn(`niemand_${P}`, WRONG), 401);
    const [z] = eventList('anmeldung_fehlgeschlagen');
    assert.equal(z?.stufe, 'warn', 'no warning line');
    // Depending on the machine, localhost is 127.0.0.1 or ::1 (shortened to the /64).
    assert.match(z.kontext.address, /^(127\.0\.0\.1|0:0:0:0::\/64)$/);
    assert.equal(z.kontext.konto, 'unbekannt');
    assert.ok(
      !lines.join('\n').includes(`niemand_${P}`) && !lines.join('\n').includes(WRONG),
      'Name or password in the log',
    );
  });

  await t.test('an unknown name is only stored as an HMAC in rate_limit_attempts', async () => {
    const X = `Vertippt-Geheim-${P}-Passwort`;
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'`);
    assert.equal(await signIn(X, WRONG), 401);
    assert.equal(await signIn(X, WRONG), 401);
    const plain = await db.get(
      `SELECT count(*)::int n FROM rate_limit_attempts WHERE key ILIKE '%' || lower($1) || '%'`,
      [X],
    );
    assert.equal(plain.n, 0, 'the entered name is in plain text in the table');
    const per = await db.get(`SELECT count FROM rate_limit_attempts WHERE key LIKE 'login-name|name:%'`);
    assert.equal(Number(per?.count), 2, 'two attempts with the same name count on the same key');
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'`);
  });

  await t.test('a successful login: exactly one info line with account and address', async () => {
    infos.length = 0;
    assert.equal(await signIn(NAME, PASS), 200);
    const success = infos.map(z => JSON.parse(z)).filter(z => /^\[anmeldung\] anmeldung_erfolgreich/.test(z.message));
    assert.equal(success.length, 1, infos.join('\n'));
    assert.equal(success[0].kontext.konto, uid);
    assert.match(success[0].kontext.address, /^(127\.0\.0\.1|0:0:0:0::\/64)$/);
    assert.equal(success[0].kontext.zugang, 'passwort');
    assert.ok(
      ![...infos, ...lines].join('\n').includes(NAME) && !infos.join('\n').includes(PASS),
      'Name or password in the log',
    );
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'`);
  });

  await t.test('wrong password: line with account, a mail when the lock is reached', async () => {
    lines.length = 0;
    for (let i = 0; i < 5; i++) assert.equal(await signIn(NAME, WRONG), 401);
    assert.deepEqual(
      eventList('anmeldung_fehlgeschlagen').map(z => z.kontext.konto),
      [uid, uid, uid, uid, uid],
    );
    await waitOnMails(1);
    assert.deepEqual(mails, [{ an: `${NAME}@example.org`, kind: 'login_throttled' }]);
  });

  await t.test('the lock is in the log', async () => {
    lines.length = 0;
    assert.equal(await signIn(NAME, PASS), 429);
    assert.deepEqual(
      eventList('anmeldung_gesperrt').map(z => z.kontext.konto),
      [uid],
    );
  });

  await t.test('the mail at most once a day', async () => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'`);
    for (let i = 0; i < 5; i++) await signIn(NAME, WRONG);
    await waitOnMails(2); // a second mail would arrive here
    assert.equal(mails.length, 1, JSON.stringify(mails));
  });

  await t.test('a wrong code', async () => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'`);
    lines.length = 0;
    const right = zf.hotp(zf.fromBase32(g), zf.timeStep());
    assert.equal(await signIn(FACTOR, PASS, right === '000000' ? '000001' : '000000'), 401);
    assert.deepEqual(
      eventList('second_factor_wrong').map(z => z.kontext.konto),
      [zfId],
    );
  });

  await t.test('a wrong setup code is in the log, the code is not', async () => {
    const secret = await zf.beginSetup(uid);
    const right = zf.hotp(zf.fromBase32(secret), zf.timeStep());
    const wrong = right === '000000' ? '000001' : '000000';
    lines.length = 0;
    assert.equal(await callFn('/second-factor/confirm', { code: wrong }), 400);
    const [z] = eventList('bestaetigung_fehlgeschlagen');
    assert.deepEqual([z?.kontext.konto, z?.kontext.kind], [uid, 'faktor']);
    assert.ok(!lines.join('\n').includes(`"${wrong}"`), 'the code is in the log');
  });

  await t.test('the line ends up in app_logs', async () => {
    console.warn(`prot-test-${P}`);
    await log.emptyLog();
    const r = await db.all(
      `SELECT level, message FROM app_logs WHERE message LIKE '%bestaetigung_fehlgeschlagen%' AND message LIKE $1`,
      [`%"konto":${uid}%`],
    );
    assert.ok(r.length >= 1 && r[0].level === 'warn', JSON.stringify(r));
  });
});
