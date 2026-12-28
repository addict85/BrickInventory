/**
 * The check before a bundle goes to Google Play (`release-check.py bundle`), run against outputs in the
 * format of `keytool -printcert -jarfile`. Runs in android.yml, job contract.
 *
 * Counter-checks (17.12.2026, each alone, then reverted):
 *   A  in bundle() `if app & set(actual)` → `if False` → red “a bundle with the app signing certificate is rejected”
 *   B  the pattern on `SHA1:` instead of `SHA256:` → red “a bundle with the upload certificate passes”
 *   C  in bundle() the `if not app` return deleted → red “a bundle with the app signing certificate is rejected”
 *      (the case without a stored value)
 *   D  one digit changed in release-certificate.sha256 → red “every server carries the certificates of the stored file”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TOOLS = __dirname;
const APP = 'a51ff2f425d94b6f31a06b7805013cc801791b28e58404dc26c7c8298380af06';
const UPLOAD = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
function file(content) {
  const f = path.join(dir, `f${n++}.txt`);
  fs.writeFileSync(f, content);
  return f;
}

function check(...args) {
  const r = spawnSync('python3', [path.join(TOOLS, 'release-check.py'), ...args], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.error, undefined, String(r.error));
  return r.status;
}

const colons = sha => sha.toUpperCase().match(/../g).join(':');
/** What `keytool -printcert -jarfile` prints for a bundle signed with these certificates. */
const keytool = (...sha) =>
  file(sha.map((s, i) => `Signer #${i + 1}:\n\nCertificate #1:\nOwner: CN=Brickfan\nCertificate fingerprints:\n` +
    `\t SHA1: ${colons(s.slice(0, 40))}\n\t SHA256: ${colons(s)}\nSignature algorithm name: SHA384withRSA\n`).join('\n'));

test('a bundle with the upload certificate passes', () => {
  assert.equal(check('bundle', keytool(UPLOAD), file(`# comment\n${APP}\n`)), 0);
  assert.equal(check('bundle', keytool(UPLOAD), file(colons(APP))), 0, 'the stored value with colons like keytool');
});

test('a bundle with the app signing certificate is rejected', () => {
  assert.equal(check('bundle', keytool(APP), file(APP)), 1);
  assert.equal(check('bundle', keytool(UPLOAD, APP), file(APP)), 1, 'next to an upload signature');
  assert.equal(check('bundle', file('Not a signed jar file'), file(APP)), 2, 'an unsigned bundle');
  assert.equal(check('bundle', keytool(UPLOAD), file('# empty\n')), 2, 'without a stored value');
  assert.equal(check('bundle', keytool(UPLOAD), file('abc\n')), 2, 'a stored value that is no SHA-256');
});

test('the stored file names the app signing certificate', () => {
  const stored = path.join(TOOLS, 'release-certificate.sha256');
  assert.equal(check('bundle', keytool(APP), stored), 1);
  assert.equal(check('bundle', keytool(UPLOAD), stored), 0);
});

test('every server carries the certificates of the stored file', () => {
  const generator = path.join(TOOLS, '../../Web-App/scripts/generate/generate-app-certificates.js');
  const r = spawnSync(process.execPath, [generator, '--check'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
});
