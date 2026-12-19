/**
 * Secrets may come from files (Docker secrets): X_FILE instead of X for
 * SESSION_SECRET, PGPASSWORD, DATABASE_URL and ADMIN_PASSWORD. Without X_FILE
 * everything stays as before.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  secretsFromFiles() not called in loadConfig → red: “the
 *      session secret comes from the file” and “both set is an error”
 *   B  the trailing line break not removed → red: “the
 *      session secret …” and “the database password …”
 *   C  the call deleted in databaseConnection → red: “the
 *      database password comes from the file”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const _req = require('../helpers/sources').buildAndRequire();
const { loadConfig, databaseConnection, ConfigError } = _req('src/infra/config.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geheimnis-datei-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
/** @param {string} name @param {string} content */
const file = (name, content) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content, { mode: 0o600 });
  return p;
};

test('the session secret comes from the file', () => {
  const env = {
    SESSION_SECRET_FILE: file('sitzung', 'aus-der-datei-lang-genug-fuer-den-start-42\n'),
    ADMIN_PASSWORD_FILE: file('verwalter', 'Verwalter-aus-Datei-1'),
  };
  const k = loadConfig(env);
  assert.equal(k.sessionSecret, 'aus-der-datei-lang-genug-fuer-den-start-42');
  assert.equal(k.adminPassword, 'Verwalter-aus-Datei-1');
  assert.equal(env.SESSION_SECRET_FILE, undefined, 'X_FILE stays, a second run reported „beide gesetzt“');
  assert.equal(loadConfig(env).sessionSecret, 'aus-der-datei-lang-genug-fuer-den-start-42');
});

test('the database password comes from the file', () => {
  const v = databaseConnection({ PGPASSWORD_FILE: file('db', 'db-aus-datei\n'), PGUSER: 'brickinventory_app' });
  assert.equal(v.password, 'db-aus-datei');
  const url = databaseConnection({ DATABASE_URL_FILE: file('url', 'postgres://a:b@c/d\n') });
  assert.equal(url.connectionString, 'postgres://a:b@c/d');
});

test('both set is an error, a missing file too', () => {
  assert.throws(
    () => loadConfig({ SESSION_SECRET: 'x'.repeat(40), SESSION_SECRET_FILE: file('s2', 'y'.repeat(40)) }),
    (/** @type {any} */ e) =>
      e instanceof ConfigError &&
      e.error.some((/** @type {string} */ f) => /SESSION_SECRET and SESSION_SECRET_FILE/.test(f)),
  );
  assert.throws(
    () => loadConfig({ PGPASSWORD_FILE: path.join(dir, 'gibt-es-nicht') }),
    (/** @type {any} */ e) =>
      e instanceof ConfigError && e.error.some((/** @type {string} */ f) => /PGPASSWORD_FILE=.*ENOENT/.test(f)),
  );
});

test('without X_FILE as before', () => {
  assert.equal(loadConfig({ SESSION_SECRET: 'wie-bisher' }).sessionSecret, 'wie-bisher');
});
