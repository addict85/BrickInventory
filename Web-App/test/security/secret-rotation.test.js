/**
 * Key rotation and the old formats of src/infra/secret.ts in one process: values, cookies and
 * files sealed under the previous key stay readable and are re-encrypted under the current one;
 * v1 values and BIENC1 files are read once; wrong keys and foreign data read as null.
 * Where the key file lives is tested in test/ops/data-key-location.test.js.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  withOldKey() returns null → red “a value sealed under the previous key …”
 *   B  readOldBuffer() returns BIENC1 data unopened → red “old formats …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const s = dist('src/infra/secret.js');
const { setConfig } = dist('src/infra/config.js');

const OLD = crypto.randomBytes(32);
const NEW = crypto.randomBytes(32);
const b64 = (/** @type {Buffer} */ b) => b.toString('base64');

/** Switches the keys and lets secret.ts load them afresh. */
function keys(/** @type {Record<string, unknown>} */ part) {
  setConfig({ dataKey: '', dataKeyOld: '', dataKeyOldFile: null, ...part });
  s._forgetKey();
}
test.after(() => {
  setConfig(null);
  s._forgetKey();
});

/** A v1 value or BIENC1 body as older versions wrote it: AES-GCM under the raw key, without context. */
function sealV1(/** @type {Buffer} */ key, /** @type {Buffer} */ data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

test('a value sealed under the previous key stays readable and is re-encrypted once', () => {
  const k = s.context('vouchers', 1);
  keys({ dataKey: b64(OLD) });
  const old = s.encrypt('PIN-1234', k);
  const oldCookie = s.encryptCookie('session', 'login');
  const oldFile = s.encryptBuffer(Buffer.from('pdf'), k);
  const oldSearch = s.searchValue('email', 'a@b.ch');
  keys({ dataKey: b64(NEW) });
  assert.equal(s.decrypt(old, k), null);
  assert.equal(s.rekey(old, k), undefined);
  keys({ dataKey: b64(NEW), dataKeyOld: b64(OLD) });
  assert.equal(s.decrypt(old, k), 'PIN-1234');
  assert.equal(s.decryptCookie(oldCookie, 'login'), 'session');
  assert.equal(s.decryptBuffer(oldFile, k)?.toString(), 'pdf');
  assert.equal(s.searchValueOld('email', 'a@b.ch'), oldSearch);
  const fresh = /** @type {string} */ (s.rekey(old, k));
  assert.ok(s.isEncrypted(fresh) && fresh !== old);
  assert.equal(s.rekey(fresh, k), undefined);
  assert.equal(s.rekey(s.encrypt('x', s.context('other')), k), undefined);
  const freshFile = /** @type {Buffer} */ (s.rekeyBuffer(oldFile, k));
  assert.equal(s.rekeyBuffer(freshFile, k), undefined);
  assert.equal(s.rekeyBuffer(Buffer.from('plain'), k), undefined);
  assert.equal(s.rekeyBuffer(s.encryptBuffer(Buffer.from('x'), s.context('other')), k), undefined);
  keys({ dataKey: b64(NEW) });
  assert.equal(s.decrypt(fresh, k), 'PIN-1234');
  assert.equal(s.decryptBuffer(freshFile, k)?.toString(), 'pdf');
  assert.equal(s.searchValueOld('email', 'a@b.ch'), null);
  assert.equal(s.rekeyBuffer(freshFile, k), undefined);
});

test('old formats: plaintext and v1 values, BIENC1 files; foreign data reads as null', () => {
  keys({ dataKey: b64(NEW) });
  const k = s.context('settings', 'smtp');
  assert.equal(s.readOldValue(null, k), null);
  assert.equal(s.readOldValue('plain secret', k), 'plain secret');
  const v1 = `v1:${b64(sealV1(NEW, Buffer.from('legacy')))}`;
  assert.equal(s.readOldValue(v1, k), 'legacy');
  assert.equal(s.readOldValue(`v1:${b64(sealV1(OLD, Buffer.from('legacy')))}`, k), null);
  assert.equal(s.decrypt(s.rekey(v1, k), k), 'legacy');
  assert.equal(s.decrypt(s.rekey('plain secret', k), k), 'plain secret');
  assert.equal(s.rekey('', k), undefined);
  assert.equal(s.rekey(`v1:${b64(Buffer.alloc(40))}`, k), undefined);
  assert.equal(s.readOldValue(s.encrypt('v2', k), k), 'v2');
  assert.equal(s.decrypt('not encrypted', k), null);
  assert.deepEqual(
    [s.encrypt('', k), s.encrypt(null, k), s.decrypt('', k), s.decrypt(undefined, k)],
    ['', null, '', null],
  );

  const bienc1 = Buffer.concat([Buffer.from('BIENC1\n'), sealV1(NEW, Buffer.from('old file'))]);
  assert.equal(s.readOldBuffer(bienc1, k)?.toString(), 'old file');
  assert.equal(s.readOldBuffer(Buffer.concat([Buffer.from('BIENC1\n'), Buffer.alloc(8)]), k), null);
  assert.equal(s.readOldBuffer(Buffer.from('%PDF-1.7'), k)?.toString(), '%PDF-1.7');
  const v2 = s.encryptBuffer(Buffer.from('new file'), k);
  assert.equal(s.readOldBuffer(v2, k)?.toString(), 'new file');
  assert.equal(s.decryptBuffer(Buffer.from('%PDF'), k), null);
  assert.equal(s.decryptCookie('AAAA', 'login'), null);
});

test('a previous key equal to the current one is no rotation; a malformed DATA_KEY stops', () => {
  keys({ dataKey: b64(NEW), dataKeyOld: b64(NEW) });
  assert.equal(s.oldKey(), null);
  assert.equal(s.oldKey(), null);
  keys({ dataKey: b64(Buffer.alloc(16)) });
  assert.throws(() => s.dataKey(), /32 Byte/);
});

test('the previous key from a file, also under its name from before the rename', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
  try {
    fs.writeFileSync(path.join(dir, 'datenschluessel.alt'), b64(OLD));
    keys({ dataKey: b64(NEW), dataKeyOldFile: path.join(dir, 'data-key.old') });
    assert.deepEqual(s.oldKey(), OLD);
    keys({ dataKey: b64(NEW), dataKeyOldFile: path.join(dir, 'missing') });
    assert.equal(s.oldKey(), null);
    fs.writeFileSync(path.join(dir, 'broken'), 'too short');
    keys({ dataKey: b64(NEW), dataKeyOldFile: path.join(dir, 'broken') });
    assert.throws(() => s.oldKey(), /holds no data key/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('signatures compare only well-formed hex of equal length', () => {
  const sig = 'a'.repeat(64);
  assert.equal(s.sameSignature(sig, sig), true);
  assert.equal(s.sameSignature(sig, 'b'.repeat(64)), false);
  assert.equal(s.sameSignature(sig, 'A'.repeat(64)), false);
  assert.equal(s.sameSignature(sig, 'a'.repeat(63)), false);
});
