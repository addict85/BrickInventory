/**
 * scripts/ops/restore.sh only unpacks a data archive if it consists of files and
 * folders under data/ (scripts/ops/check-archive.sh). The real
 * script runs with a valid dump: a malicious archive aborts BEFORE the
 * confirmation prompt, a good one gets as far as the prompt (ended there with „nein",
 * docker is never reached).
 *
 * Counter-checks (measured 01.11.2026, each on its own):
 *   A  call of check-archive.sh removed in restore.sh → red for all
 *      malicious archives („erreicht die Rückfrage nicht")
 *   B  check for links removed → red: „Verknüpfung nach aussen"
 *      and „harter Link"
 *   C  check for ".." removed → red: „Pfad mit .."
 *   D  check for data/ removed → red: „absoluter Pfad", „anderer Ordner"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const RESTORE = path.join(ROOT, 'scripts', 'ops', 'restore.sh');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-archiv-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const DUMP = path.join(tmp, 'db.sql.gz');
fs.writeFileSync(DUMP, zlib.gzipSync('SELECT 1;\n--\n-- PostgreSQL database dump complete\n--\n'));

/** Build an archive from a working folder; `build(dir)` creates the content.
 * @param {string} name
 * @param {(dir: string) => void} build
 */
function archive(name, build, tarArgs = ['data']) {
  const dir = path.join(tmp, `quelle-${name}`);
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'bild.jpg'), 'x');
  build(dir);
  const target = path.join(tmp, `${name}.tar.gz`);
  execFileSync('tar', ['czf', target, '-C', dir, ...tarArgs]);
  return target;
}

/** restore.sh in the empty folder, input „nein": it never gets further than the prompt.
 * @param {string} tar
 */
function restore(tar) {
  const run = path.join(tmp, `lauf-${path.basename(tar)}`);
  fs.mkdirSync(run, { recursive: true });
  const r = spawnSync('sh', [RESTORE, DUMP, tar], {
    cwd: run,
    input: 'nein\n',
    encoding: 'utf8',
    env: { ...process.env, PATH: '/usr/bin:/bin' },
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

test('a good archive gets as far as the confirmation prompt', () => {
  const r = restore(archive('gut', (/** @type {string} */ o) => fs.mkdirSync(path.join(o, 'data', 'anleitungen'))));
  assert.match(r.out, /archive checked/, r.out);
  assert.match(r.out, /Aborted/, r.out);
});

const EVIL = {
  'Verknüpfung nach aussen': () =>
    archive('link', (/** @type {string} */ o) => fs.symlinkSync('/etc', path.join(o, 'data', 'aussen'))),
  'harter Link': () =>
    archive('hart', (/** @type {string} */ o) =>
      fs.linkSync(path.join(o, 'data', 'bild.jpg'), path.join(o, 'data', 'zwilling.jpg')),
    ),
  'Pfad mit ..': () => archive('punkte', () => {}, ['--transform', 's,^data/bild.jpg,data/../../boese.jpg,', 'data']),
  'absoluter Pfad': () =>
    archive('absolut', () => {}, ['-P', '--transform', 's,^data/bild.jpg,/tmp/boese.jpg,', 'data']),
  'anderer Ordner': () =>
    archive(
      'anderer',
      (/** @type {string} */ o) => {
        fs.mkdirSync(path.join(o, 'keys'));
        fs.writeFileSync(path.join(o, 'keys', 'data-key'), 'k');
      },
      ['data', 'keys'],
    ),
};

// db-roles before (roles and ownership for restoring as the migration role) and after the migrations.
// Counter-check (measured 02.11.2026): one of the two calls of db-roles
// removed → red. (11.11.2026) the run of migration removed → red. (06.12.2026) the second
// call of db-roles again before the migration → red (order of the calls).
test('after restoring migration runs, db-roles adjusts the roles, then app and jobs start', () => {
  const run = path.join(tmp, 'lauf-rolle');
  fs.mkdirSync(path.join(run, 'keys'), { recursive: true });
  fs.writeFileSync(path.join(run, 'keys', 'data-key'), 'k');
  const bin = path.join(tmp, 'bin-rolle');
  fs.mkdirSync(bin);
  const log = path.join(tmp, 'docker.log');
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> '${log}'\ncat > /dev/null\n`, {
    mode: 0o755,
  });
  const r = spawnSync('sh', [RESTORE, DUMP], {
    cwd: run,
    input: 'yes\n',
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = fs
    .readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map(line => line.split(' ').slice(0, 4).join(' '));
  assert.deepEqual(calls, [
    'compose run --rm db-roles',
    'compose exec -T postgres',
    'compose run --rm migration',
    'compose run --rm db-roles',
    'compose restart app jobs',
  ]);
});

for (const [fall, build] of Object.entries(EVIL)) {
  test(`rejected: ${fall}`, () => {
    const tar = build();
    const r = restore(tar);
    assert.notEqual(r.status, 0);
    assert.match(
      r.out,
      /ERROR: .*aborted, nothing changed/,
      `${fall}: does not reach the confirmation prompt — output: ${r.out}`,
    );
    assert.doesNotMatch(r.out, /Continue\?/, `${fall}: does not reach the confirmation prompt`);
  });
}
