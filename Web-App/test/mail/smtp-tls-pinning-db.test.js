/**
 * The mailer always checks the certificate of the mail server. A self-signed
 * certificate is trusted via the entered PEM, a fingerprint pins
 * exactly one certificate; the old exception smtp_insecure_tls no longer
 * works. Checked against an SMTP server in the test (TLS, self-signed).
 *
 * Counter-checks (measured 01.11.2026):
 *   A  mailer.ts at state e21f747 (smtp_insecure_tls switches off) → red: all
 *      cases, first “without PEM …” (delivered unchecked with the legacy setting)
 *   B  checkPeer() (src/mail/transport.ts) always delivers undefined → red: “a wrong
 *      fingerprint aborts” and “without a fingerprint the hostname applies …”
 *   C  `ca` not passed to nodemailer → red: “with PEM it is delivered …”,
 *      “without a fingerprint …” and “the form …”
 *   D  isValidGlobalValue() without GLOBAL_RULES → red: “the form …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, openssl in the path.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATA_KEY = Buffer.alloc(32, 9).toString('base64');

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { routerServer, portOf, adminProven } = require('../helpers/server');
const db = testData();
const mailer = _req('src/mail/mailer.js');
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

/** Self-signed, with the given subjectAltName.
 * @param {string} dir
 * @param {string} name
 * @param {string} san
 */
function certificate(dir, name, san) {
  const key = path.join(dir, `${name}.key`),
    crt = path.join(dir, `${name}.crt`);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      key,
      '-out',
      crt,
      '-days',
      '2',
      '-subj',
      `/CN=${name}`,
      '-addext',
      `subjectAltName=${san}`,
    ],
    { stdio: 'ignore' },
  );
  const pem = fs.readFileSync(crt, 'utf8');
  return { key: fs.readFileSync(key), pem, fp: new crypto.X509Certificate(pem).fingerprint256 };
}

/** Just enough SMTP for nodemailer: EHLO, AUTH PLAIN, MAIL, RCPT, DATA, QUIT.
 * @param {{ key: Buffer; pem: string; fp: string; }} entry
 */
function smtpServer(entry) {
  /** @type {string[]} */
  const post = [];
  const srv = tls.createServer({ key: entry.key, cert: entry.pem }, s => {
    let buffer = '';
    /** @type {string | null} */
    let data = null;
    s.on('error', () => {});
    s.write('220 test ESMTP\r\n');
    s.on('data', b => {
      buffer += b.toString('latin1');
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const row = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (row === '.') {
            post.push(data);
            data = null;
            s.write('250 angenommen\r\n');
          } else data += row + '\n';
          continue;
        }
        const command = row.slice(0, 4).toUpperCase();
        if (command === 'EHLO') s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (command === 'AUTH') s.write('235 ok\r\n');
        else if (command === 'DATA') {
          data = '';
          s.write('354 weiter\r\n');
        } else if (command === 'QUIT') s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      }
    });
  });
  srv.on('tlsClientError', () => {});
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, post, port: portOf(srv) })));
}

test('SMTP over TLS only with a verified certificate', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const KEY = [
    'smtp_host',
    'smtp_port',
    'smtp_user',
    'smtp_pass',
    'smtp_secure',
    'smtp_from',
    'smtp_tls_ca',
    'smtp_tls_fingerprint',
    'smtp_insecure_tls',
  ];
  const prior = await db.all('SELECT key, value FROM global_settings WHERE key = ANY($1)', [KEY]);
  const CHEF = `smtp_tls_${process.pid}`,
    PASS = 'Smtp-Tls-Pruefung-1';
  await db.run('DELETE FROM users WHERE username = $1', [CHEF]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_admin, is_active, email_verified)
    VALUES ($1, $2, true, true, true) RETURNING id`,
      [CHEF, bcrypt.hashSync(PASS, 4)],
    )
  ).id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtp-tls-'));
  const right = certificate(dir, 'localhost', 'IP:127.0.0.1,DNS:localhost');
  const foreign = certificate(dir, 'mail.intern', 'DNS:mail.intern');
  const a = await smtpServer(right),
    b = await smtpServer(foreign);
  t.after(async () => {
    a.srv.close();
    b.srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
    await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
    for (const row of prior)
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2)', [row.key, row.value]);
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });

  const put = async (/** @type {Record<string, unknown>} */ values) => {
    await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
    const all = {
      smtp_host: '127.0.0.1',
      smtp_user: 'u',
      smtp_pass: 'p',
      smtp_secure: '1',
      smtp_from: 'test@example.org',
      ...values,
    };
    for (const [k, v] of Object.entries(all))
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2)', [k, String(v)]);
    await _req('src/settings/settings.js').reencryptLegacyGlobalValues();
  };
  let nr = 0;
  /** @param {{ post: string | (string)[]; }} server */
  const send = async server => {
    const mailSubject = `Probe ${++nr}`,
      beforeNumber = server.post.length;
    const r = await mailer.sendMail({ to: 'ziel@example.org', subject: mailSubject, text: 'Hallo' });
    const delivered = server.post.length > beforeNumber && server.post.at(-1)?.includes(mailSubject);
    return { delivered, error: r.success ? null : r.code, reason: r.success ? null : (r.vars?.reason ?? null) };
  };

  await t.test('without PEM nothing is delivered, not even with the legacy setting', async () => {
    await put({ smtp_port: a.port, smtp_insecure_tls: '1' });
    const r = await send(a);
    assert.equal(r.delivered, false);
    assert.equal(r.error, 'smtp_certificate');
    assert.equal(await mailer.reportSmtpLegacySetting(), true);
    assert.equal((await _req('src/mail/transport.js').testSmtp()).code, 'smtp_certificate');
  });

  await t.test('with PEM it is delivered, with the right fingerprint too', async () => {
    await put({ smtp_port: a.port, smtp_tls_ca: right.pem });
    assert.deepEqual(await send(a), { delivered: true, error: null, reason: null });
    await put({
      smtp_port: a.port,
      smtp_tls_ca: right.pem,
      smtp_tls_fingerprint: right.fp.replace(/:/g, '').toLowerCase(),
    });
    assert.deepEqual(await send(a), { delivered: true, error: null, reason: null });
  });

  await t.test('a wrong fingerprint aborts', async () => {
    await put({ smtp_port: a.port, smtp_tls_ca: right.pem, smtp_tls_fingerprint: foreign.fp });
    const r = await send(a);
    assert.equal(r.delivered, false);
    assert.deepEqual([r.error, /fingerprint/.test(r.reason)], ['smtp_certificate', true]);
  });

  await t.test('without a fingerprint the hostname applies, with it exactly the certificate', async () => {
    await put({ smtp_port: b.port, smtp_tls_ca: foreign.pem });
    assert.equal((await send(b)).delivered, false);
    await put({ smtp_port: b.port, smtp_tls_ca: foreign.pem, smtp_tls_fingerprint: foreign.fp });
    assert.deepEqual(await send(b), { delivered: true, error: null, reason: null });
  });

  await t.test('the form only takes readable values and clears the legacy setting', async () => {
    await put({ smtp_port: a.port, smtp_insecure_tls: '1' });
    const { base } = routerServer(_req, {
      session: { userId: uid, isAdmin: true, ...adminProven() },
      routes: { '/api/v2': 'routes/api/settings.js' },
      t,
    });
    /** @param {object} body */
    const storeIt = body =>
      fetch(`${base}/api/v2/settings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ admin_password: PASS, ...body }),
      }).then(async r => ({ status: r.status, body: await r.json() }));
    assert.equal((await storeIt({ smtp_tls_fingerprint: 'AB:CD' })).status, 400);
    assert.equal((await storeIt({ smtp_tls_ca: 'kein Zertifikat' })).status, 400);
    const r = await storeIt({ smtp_tls_fingerprint: right.fp, smtp_tls_ca: right.pem });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const saved = Object.fromEntries(
      (await db.all('SELECT key, value FROM global_settings WHERE key = ANY($1)', [KEY])).map(row => [
        row.key,
        row.value,
      ]),
    );
    assert.equal(saved.smtp_tls_fingerprint, right.fp);
    assert.equal(saved.smtp_insecure_tls, undefined);
    assert.equal(await mailer.reportSmtpLegacySetting(), false);
    assert.deepEqual(await send(a), { delivered: true, error: null, reason: null });
  });
});
