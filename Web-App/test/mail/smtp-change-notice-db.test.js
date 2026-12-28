/**
 * A changed mail server is reported to all administrators through the server in force before: the new one
 * may be the intruder's, who would then receive the only trace himself.
 *
 * Counter-checks (measured 26.12.2026, each alone):
 *   A  saveSettings() passes no server to notifyAdminsInBackground() → red: “the hint travels through the previous
 *      mail server”
 *   B  saveSettings() sends the hint for every sensitive key → red: “a first mail server sends no hint”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const nodemailer = require(path.join(__dirname, '..', '..', 'node_modules', 'nodemailer'));
/** @type {{ host: string, port: number, pass: string, to: string, text: string }[]} */
const sent = [];
nodemailer.createTransport = (/** @type {any} */ o) => ({
  sendMail: async (/** @type {any} */ m) => {
    sent.push({ host: o.host, port: o.port, pass: o.auth.pass, to: m.to, text: m.text });
    return { messageId: 'fake' };
  },
});

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { sleep, until } = require('../helpers/time');
const { routerServer, adminProven } = require('../helpers/server');
const db = S.testData();

test('a changed mail server', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = [`smtp_a_${process.pid}`, `smtp_b_${process.pid}`];
  /** @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
           VALUES ($1, $2, 'x', true, true, true) RETURNING id`,
          [n, `${n}@example.org`],
        )
      ).id,
    );
  const clear = () => db.run(`DELETE FROM global_settings WHERE key LIKE 'smtp\\_%'`);
  await clear();
  t.after(async () => {
    await clear();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await db.pool.end().catch(() => {});
  });
  const { base } = routerServer(_req, {
    session: { userId: ids[0], isAdmin: true, ...adminProven() },
    routes: { '/api/v2': 'routes/api/settings.js' },
    t,
  });
  const store = async (/** @type {unknown} */ body) => {
    const r = await fetch(`${base}/api/v2/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 200, await r.text());
  };
  const own = () => sent.filter(m => names.some(n => m.to === `${n}@example.org`));
  const both = () => own().length === 2;

  await t.test('a first mail server sends no hint', async () => {
    await store({ smtp_host: '192.0.2.25', smtp_port: '465', smtp_user: 'versand', smtp_pass: 'geheim-alt' });
    await sleep(300);
    assert.deepEqual(own(), []);
  });

  await t.test('the hint travels through the previous mail server', async () => {
    await store({ smtp_host: '192.0.2.66', smtp_pass: 'geheim-neu' });
    assert.ok(await until(both, 5000), `${own().length} of 2 administrators told`);
    for (const m of own()) {
      assert.deepEqual([m.host, m.port, m.pass], ['192.0.2.25', 465, 'geheim-alt']);
      assert.match(m.text, /smtp_host, smtp_pass/);
      assert.ok(!m.text.includes('geheim'), 'names only, no values');
    }
  });

  await t.test('switching sending off is reported as well, saving the same again is not', async () => {
    sent.length = 0;
    await store({ smtp_host: '192.0.2.66' });
    await store({ smtp_host: '' });
    assert.ok(await until(both, 5000), `${own().length} of 2 administrators told`);
    await sleep(200);
    assert.deepEqual(
      own().map(m => m.host),
      ['192.0.2.66', '192.0.2.66'],
    );
  });
});
