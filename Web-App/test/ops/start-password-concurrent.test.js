/**
 * The initial password file also arises when several processes write it
 * at the same time (parallel test files share data/), and a prepared
 * symlink at the target place does not redirect the password.
 *
 * Counter-checks (measured 11.11.2026, each on its own):
 *   A  writeStartPassword() (src/account/credentials/startPassword.ts) again as rmSync + writeFileSync
 *      with flag 'wx' on the target file → red: “all processes write the file” (EEXIST)
 *   B  writeFileSync directly on the target file with flag 'w' → red: “the symlink redirects nothing”
 *   C  (20.12.2026) moveLegacyStartPassword() leaves data/admin-startpasswort.txt or overwrites a newer
 *      file → red: “a start password from data/ moves once …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'startpasswort-gleich-'));
process.env.APP_ROOT = root;
const _req = require('../helpers/sources').buildAndRequire();
const mod = require.resolve(
  path.join(__dirname, '..', '..', 'dist', 'src', 'account', 'credentials', 'startPassword.js'),
);

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** @param {number} nr @returns {Promise<{ code: number | null, error: string }>} */
function writer(nr) {
  const code = `const s = require(${JSON.stringify(mod)});
    for (let i = 0; i < 40; i++) s.writeStartPassword('admin', 'p${nr}-' + i);`;
  return new Promise(done => {
    const k = spawn(process.execPath, ['-e', code], {
      env: { ...process.env, APP_ROOT: root },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let error = '';
    k.stderr.on('data', d => {
      error += d;
    });
    k.on('exit', code => done({ code, error }));
  });
}

test('all processes write the file', async () => {
  const results = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(writer));
  for (const e of results)
    assert.equal(
      e.code,
      0,
      e.error.split('\n').find((/** @type {string} */ line) => line.includes('Error')) ?? e.error,
    );
  const file = _req('src/account/credentials/startPassword.js').startPasswordFile();
  assert.match(fs.readFileSync(file, 'utf8'), /^admin\np\d-\d+\n$/);
  const remainders = fs.readdirSync(path.dirname(file)).filter(n => n.startsWith('admin.txt.'));
  assert.deepEqual(remainders, [], 'no half-written files stay behind');
});

test('the symlink redirects nothing', () => {
  const s = _req('src/account/credentials/startPassword.js');
  const file = s.startPasswordFile();
  const foreign = path.join(root, 'fremd.txt');
  fs.writeFileSync(foreign, 'unberuehrt');
  fs.rmSync(file, { force: true });
  fs.symlinkSync(foreign, file);
  s.writeStartPassword('admin', 'geheim');
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'unberuehrt');
  assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a start password from data/ moves once and never over a newer one', () => {
  const s = _req('src/account/credentials/startPassword.js');
  const legacy = path.join(root, 'data', 'admin-startpasswort.txt');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.rmSync(s.startPasswordFile(), { force: true });
  fs.writeFileSync(legacy, 'admin\nvon-frueher\n', { mode: 0o600 });
  s.moveLegacyStartPassword();
  assert.equal(fs.readFileSync(s.startPasswordFile(), 'utf8'), 'admin\nvon-frueher\n');
  assert.equal(fs.existsSync(legacy), false, 'the copy in data/ is gone');
  fs.writeFileSync(legacy, 'admin\nnoch-aelter\n');
  s.moveLegacyStartPassword();
  assert.equal(fs.readFileSync(s.startPasswordFile(), 'utf8'), 'admin\nvon-frueher\n', 'the newer file stays');
  assert.equal(fs.existsSync(legacy), false);
});
