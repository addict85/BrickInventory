/**
 * The random initial password of the first admin does not stand in the log but
 * in a file with 0600 beside the data key (keys/start-password), never in data/ and so never in
 * its backup; the log only names the path. With the first own password change the file disappears.
 *
 * Counter-checks (measured 09.11.2026, each on its own):
 *   A  in createStartAdmin() (src/account/registration/startAdmin.ts) the password additionally output via
 *      console.log → red: “the log names the path, not the password”
 *   B  in writeStartPassword() `mode: 0o644` → red: “only the service can read it”
 *   C  in changeOwnPassword() (src/account/accounts/accounts.ts) startPasswordDone()
 *      deleted → red: “the first password change deletes the file”
 *   D  (20.12.2026) startPasswordFile() back in DATA_DIR → red: “the file lies outside data/”
 *      (readFileSync of keys/start-password/admin.txt fails first)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL (the schema is created anew).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
delete process.env.ADMIN_PASSWORD;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'startpasswort-'));
process.env.APP_ROOT = root;

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const { noDb } = require('../helpers/db');

test('initial password in a file instead of the log', async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  t.after(async () => {
    await db.pool.end().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  });
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  /** @type {string[]} */
  const output = [];
  const original = { log: console.log, warn: console.warn, write: process.stdout.write };
  console.log = console.warn = (...a) => {
    output.push(a.join(' '));
  };
  process.stdout.write = s => {
    output.push(String(s));
    return true;
  };
  try {
    await db.initSchemaOnce();
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    process.stdout.write = original.write;
  }

  const file = path.join(root, 'keys', 'start-password', 'admin.txt');
  const [name, password] = fs.readFileSync(file, 'utf8').split('\n');
  const admin = await db.get("SELECT id, password_hash, must_change_password FROM users WHERE username = 'admin'");

  await t.test("the file carries the account's password", async () => {
    assert.equal(name, 'admin');
    assert.ok(await _req('src/account/credentials/passwordHash.js').passwordFits(password, admin.password_hash));
    assert.equal(admin.must_change_password, true);
  });
  await t.test('the file lies outside data/', () => {
    const data = path.join(root, 'data');
    const inData = fs.existsSync(data) ? fs.readdirSync(data, { recursive: true }) : [];
    assert.deepEqual(
      inData.filter(n => String(n).includes('passw')),
      [],
    );
  });
  await t.test('only the service can read it', () => {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
  await t.test('the log names the path, not the password', () => {
    const log = output.join('\n');
    assert.ok(log.includes(file), log);
    assert.ok(!log.includes(password), 'password in the log');
  });
  await t.test('the first password change deletes the file', async () => {
    await _req('src/account/accounts/accounts.js').changeOwnPassword(admin.id, 'ein-neues-langes-Passwort-42');
    assert.equal(fs.existsSync(file), false);
  });
});
