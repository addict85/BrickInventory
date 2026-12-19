/**
 * Encrypted backups: backup.sh with BACKUP_AGE_RECIPIENTS stores only
 * *.age files (no plain text next to them), restore.sh decrypts them with
 * BACKUP_AGE_IDENTITY and then checks as usual. Real `age`, `docker`
 * is a stand-in that delivers a complete dump or plays psql.
 *
 * Counter-checks (measured 03.11.2026, each alone):
 *   A  in backup.sh `rm -f "$1"` after encrypting deleted → red:
 *      “no plain text next to the encrypted backup" (and part 2)
 *   B  in restore.sh decryption skipped (DUMP stays *.age) → red:
 *      “restore.sh loads the encrypted backup” (end marker missing)
 *   C  in backup.sh the check for age at the start deleted → red: “without age
 *      no plain text"
 *   D  (03.11.2026, default encrypted) in backup.sh the abort without
 *      recipient deleted (branch `else … exit 1`) → red: “without recipients no backup”
 *   E  the default ./backup-recipients.txt deleted → red: “the recipients from backup-recipients.txt apply without further information” (abort instead of .age)
 *   F  BACKUP_PLAINTEXT no longer respected (branch deleted) → red:
 *      “unencrypted only with BACKUP_PLAINTEXT=yes"
 * Counter-checks (measured 04.11.2026, each alone):
 *   G  scripts/ops/backup.sh at state 5c2e641 (gzip/tar write to the target, age
 *      afterwards) → red: “there is never plaintext at the target, not even during the backup” (db_….sql.gz seen)
 *   H  in backup.sh the removal of $PART in the trap deleted → red: “a dump without an end marker leaves nothing at the target”
 *   I  in restore.sh the pre-pass against backslash lines deleted → red:
 *      “restore.sh rejects psql commands in the dump”
 * Counter-checks (round 13, H4; measured 04.11.2026, each alone):
 *   J  in backup.sh `|| echo $? > "$WORK/tar"` deleted → red: “a tar error
 *      aborts …” (exit 0, archive at the target)
 *   K  in backup.sh the check UNREADABLE deleted → red: “an unreadable file
 *      under data/ …” (tar only reported the error after the dump)
 *   L  (15.12.2026) the marker block at the end of backup.sh deleted → red: “a complete backup leaves its
 *      time …” (no data/.last-backup); lastBackupAt() without the date check → red: the same test (garbage)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

/** Otherwise a hanging script blocks the file and with it the whole run. */
const CALL_DEADLINE = 120_000;

const ROOT = path.join(__dirname, '..', '..');
const { lastBackupAt } = require('../helpers/sources').buildAndRequire()('src/management/service.js');
const hasAge = spawnSync('age', ['--version']).status === 0;

/** @param {import('node:test').TestContext} t */
function setup(t, basis = os.tmpdir()) {
  const tmp = fs.mkdtempSync(path.join(basis, 'sicherung-age-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  // exec (restore: psql reads the dump) records what arrives; otherwise dump or silence.
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh
case "$2" in
  exec) if [ "$5" = pg_dump ]; then printf -- '-- Dump\\nCREATE TABLE probe();\\n-- PostgreSQL database dump complete\\n'; else cat > '${path.join(tmp, 'eingespielt.sql')}'; fi ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  const work = path.join(tmp, 'installation');
  fs.mkdirSync(path.join(work, 'data', 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(work, 'keys'));
  fs.writeFileSync(path.join(work, 'keys', 'data-key'), 'k');
  fs.writeFileSync(path.join(work, 'data', 'uploads', 'anleitung.pdf'), '%PDF-1.4 geheim');
  const identity = path.join(tmp, 'privat.txt');
  if (hasAge) execFileSync('age-keygen', ['-o', identity], { stdio: 'pipe' });
  const recipient = hasAge ? fs.readFileSync(identity, 'utf8').match(/public key: (age1\w+)/)[1] : 'age1probe';
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  /** @type {Record<string, string>} */
  const scriptList = {
    'backup.sh': path.join(ROOT, 'scripts', 'ops', 'backup.sh'),
    'restore.sh': path.join(ROOT, 'scripts', 'ops', 'restore.sh'),
  };
  /** @param {string} script @param {string[]} args */
  const run = (script, args, more = {}, input = '') =>
    spawnSync('sh', [scriptList[script], ...args], {
      cwd: work,
      encoding: 'utf8',
      input,
      env: { ...env, ...more },
      timeout: CALL_DEADLINE,
    });
  return { tmp, work, target: path.join(tmp, 'ziel'), identity, recipient, lauf: run };
}

test('no plaintext next to the encrypted backup', t => {
  if (!hasAge) {
    if (process.env.CI) assert.fail('age is missing in the CI run');
    t.skip('age not installed');
    return;
  }
  const a = setup(t);
  const r = a.lauf('backup.sh', [a.target], { BACKUP_AGE_RECIPIENTS: a.recipient });
  assert.equal(r.status, 0, r.stderr);
  const files = fs.readdirSync(a.target).sort();
  assert.deepEqual(
    files.map(n => n.replace(/_\d{4}-\d\d-\d\d_\d{4}/, '')),
    ['data.tar.gz.age', 'db.sql.gz.age'],
    `no plain text next to the encrypted backup: ${files}`,
  );
  for (const n of files) {
    const raw = fs.readFileSync(path.join(a.target, n));
    assert.match(raw.subarray(0, 40).toString('latin1'), /^age-encryption\.org\/v1/);
    assert.ok(!raw.includes('geheim') && !raw.includes('PostgreSQL database dump'), `${n} contains plain text`);
    assert.equal(fs.statSync(path.join(a.target, n)).mode & 0o077, 0);
  }
});

test('restore.sh loads the encrypted backup', t => {
  if (!hasAge) {
    if (process.env.CI) assert.fail('age is missing in the CI run');
    t.skip('age not installed');
    return;
  }
  const a = setup(t);
  assert.equal(a.lauf('backup.sh', [a.target], { BACKUP_AGE_RECIPIENTS: a.recipient }).status, 0);
  const [data, dump] = fs
    .readdirSync(a.target)
    .sort()
    .map(n => path.join(a.target, n));
  fs.rmSync(path.join(a.work, 'data'), { recursive: true });
  const without = a.lauf('restore.sh', [dump, data], {}, 'yes\n');
  assert.notEqual(without.status, 0, 'restored without a private key');
  assert.match(without.stderr, /BACKUP_AGE_IDENTITY/);
  const r = a.lauf('restore.sh', [dump, data], { BACKUP_AGE_IDENTITY: a.identity }, 'yes\n');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(fs.readFileSync(path.join(a.tmp, 'eingespielt.sql'), 'utf8'), /CREATE TABLE probe\(\);/);
  assert.equal(fs.readFileSync(path.join(a.work, 'data', 'uploads', 'anleitung.pdf'), 'utf8'), '%PDF-1.4 geheim');
});

test('without age no plaintext', t => {
  const a = setup(t);
  const r = a.lauf('backup.sh', [a.target], {
    BACKUP_AGE_RECIPIENTS: 'age1probe',
    AGE: path.join(a.tmp, 'gibt-es-nicht'),
  });
  assert.notEqual(r.status, 0, 'no plain text without age');
  assert.deepEqual(fs.existsSync(a.target) ? fs.readdirSync(a.target) : [], []);
});

test('without recipients no backup', t => {
  const a = setup(t);
  const r = a.lauf('backup.sh', [a.target]);
  assert.notEqual(r.status, 0, 'backed up without a recipient');
  assert.match(r.stderr, /no recipient.*nothing backed up/s);
  assert.match(r.stderr, /backup-recipients\.txt/);
  assert.match(r.stderr, /BACKUP_PLAINTEXT=yes/);
  assert.deepEqual(fs.existsSync(a.target) ? fs.readdirSync(a.target) : [], []);
});

test('the recipients from backup-recipients.txt apply without further information', t => {
  if (!hasAge) {
    if (process.env.CI) assert.fail('age is missing in the CI run');
    t.skip('age not installed');
    return;
  }
  const a = setup(t);
  fs.writeFileSync(path.join(a.work, 'backup-recipients.txt'), `# Sicherung\n${a.recipient}\n`);
  const r = a.lauf('backup.sh', [a.target]);
  assert.equal(r.status, 0, r.stderr);
  const files = fs.readdirSync(a.target).sort();
  assert.deepEqual(
    files.map(n => n.replace(/_\d{4}-\d\d-\d\d_\d{4}/, '')),
    ['data.tar.gz.age', 'db.sql.gz.age'],
  );
  // Round trip: restore.sh decrypts with the private key and restores.
  const [data, dump] = files.map(n => path.join(a.target, n));
  fs.rmSync(path.join(a.work, 'data'), { recursive: true });
  const row = a.lauf('restore.sh', [dump, data], { BACKUP_AGE_IDENTITY: a.identity }, 'yes\n');
  assert.equal(row.status, 0, row.stdout + row.stderr);
  assert.match(fs.readFileSync(path.join(a.tmp, 'eingespielt.sql'), 'utf8'), /CREATE TABLE probe\(\);/);
  assert.equal(fs.readFileSync(path.join(a.work, 'data', 'uploads', 'anleitung.pdf'), 'utf8'), '%PDF-1.4 geheim');
});

test('unencrypted only with BACKUP_PLAINTEXT=yes', t => {
  const a = setup(t);
  const no = a.lauf('backup.sh', [a.target], { BACKUP_PLAINTEXT: '1' });
  assert.notEqual(no.status, 0, 'BACKUP_PLAINTEXT=1 is not enough, only „ja“');
  const r = a.lauf('backup.sh', [a.target], { BACKUP_PLAINTEXT: 'yes' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARNING: not encrypted/);
  assert.deepEqual(
    fs
      .readdirSync(a.target)
      .map(n => n.replace(/_\d{4}-\d\d-\d\d_\d{4}/, ''))
      .sort(),
    ['data.tar.gz', 'db.sql.gz'],
  );
});

test('a complete backup leaves its time for the admin page, a refused one does not', async t => {
  const a = setup(t);
  const marker = path.join(a.work, 'data', '.last-backup');
  assert.notEqual(a.lauf('backup.sh', [a.target]).status, 0, 'without recipients the backup is refused');
  assert.equal(fs.existsSync(marker), false, 'a refused backup wrote its marker');
  assert.equal(await lastBackupAt(marker), null);
  const before = Date.now() - 1000;
  assert.equal(a.lauf('backup.sh', [a.target], { BACKUP_PLAINTEXT: 'yes' }).status, 0);
  const at = await lastBackupAt(marker);
  assert.ok(at && Date.parse(at) >= before - 60_000 && Date.parse(at) <= Date.now(), `marker time: ${at}`);
  fs.writeFileSync(marker, 'gestern');
  assert.equal(await lastBackupAt(marker), null, 'text that is no time counts as no backup');
});

test('there is never plaintext at the target, not even during the backup', t => {
  if (!hasAge) {
    if (process.env.CI) assert.fail('age is missing in the CI run');
    t.skip('age not installed');
    return;
  }
  const a = setup(t);
  const bin = path.join(a.tmp, 'bin'),
    probe = path.join(a.tmp, 'probe');
  // See what lies at the target in the middle of the dump and after tar.
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh
printf -- '-- Dump\\nCREATE TABLE probe();\\n'
sleep 1; ls '${a.target}' >> '${probe}'
printf -- '-- PostgreSQL database dump complete\\n'
`,
    { mode: 0o755 },
  );
  const realTar = spawnSync('sh', ['-c', 'command -v tar'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(
    path.join(bin, 'tar'),
    `#!/bin/sh\n'${realTar}' "$@"; s=$?; ls '${a.target}' >> '${probe}'; exit $s\n`,
    { mode: 0o755 },
  );
  const r = a.lauf('backup.sh', [a.target], { BACKUP_AGE_RECIPIENTS: a.recipient });
  assert.equal(r.status, 0, r.stderr);
  const seen = fs.readFileSync(probe, 'utf8').split('\n').filter(Boolean);
  assert.ok(
    seen.some(n => /^db_.*\.sql\.gz\.age$/.test(n)),
    `Precondition: looked at by tar: ${seen}`,
  );
  assert.deepEqual(
    seen.filter(n => !/\.age(\.part)?$/.test(n)),
    [],
    'Plain text at the destination',
  );
});

test('a dump without an end marker leaves nothing at the target', t => {
  if (!hasAge) {
    if (process.env.CI) assert.fail('age is missing in the CI run');
    t.skip('age not installed');
    return;
  }
  const a = setup(t);
  fs.writeFileSync(path.join(a.tmp, 'bin', 'docker'), "#!/bin/sh\nprintf -- '-- Dump, abgebrochen\\n'\nexit 1\n", {
    mode: 0o755,
  });
  const r = a.lauf('backup.sh', [a.target], { BACKUP_AGE_RECIPIENTS: a.recipient });
  assert.notEqual(r.status, 0, 'a torso counts as a backup');
  assert.match(r.stderr, /end marker missing/);
  assert.deepEqual(fs.readdirSync(a.target), [], 'a half file stays at the destination');
});

test('restore.sh rejects psql commands in the dump', t => {
  const a = setup(t);
  const cracked = path.join(a.tmp, 'geknackt');
  for (const row of [`\\! touch '${cracked}'`, `  \\copy x to program 'touch ${cracked}'`]) {
    const dump = path.join(a.tmp, 'fremd.sql');
    fs.writeFileSync(
      dump,
      `-- Dump\nCOPY t (x) FROM stdin;\n\\\\in den Daten erlaubt\n\\.\n${row}\n-- PostgreSQL database dump complete\n`,
    );
    execFileSync('gzip', ['-f', dump]);
    const r = a.lauf('restore.sh', [`${dump}.gz`], {}, 'yes\n');
    assert.notEqual(r.status, 0, `restored: ${row}`);
    assert.match(r.stderr, /psql commands/);
    assert.ok(!fs.existsSync(path.join(a.tmp, 'eingespielt.sql')), 'psql got the dump');
  }
  assert.ok(!fs.existsSync(cracked));
});

test('a tar error aborts and leaves no archive', t => {
  const a = setup(t);
  fs.writeFileSync(
    path.join(a.tmp, 'bin', 'tar'),
    "#!/bin/sh\nprintf 'halb'\necho 'tar: data/x: Cannot open' >&2\nexit 2\n",
    { mode: 0o755 },
  );
  const r = a.lauf('backup.sh', [a.target], { BACKUP_PLAINTEXT: 'yes' });
  assert.notEqual(r.status, 0, 'a tar error aborts …');
  assert.match(r.stderr, /tar ended with status 2/);
  assert.deepEqual(
    fs.readdirSync(a.target).filter(n => n.startsWith('data_')),
    [],
    'a half archive is left at the destination',
  );
});

test('an unreadable file under data/ aborts before the dump', t => {
  // As root the script below runs as “nobody”; its path must lead through all folders.
  // TMPDIR and the working tree may be private (0700), /tmp never is.
  const a = setup(t, process.getuid() === 0 ? '/tmp' : os.tmpdir());
  const secret = path.join(a.work, 'data', 'uploads', 'fremd.pdf');
  fs.writeFileSync(secret, 'nur für den Dienst', { mode: 0o600 });
  let r;
  if (process.getuid() === 0) {
    // root reads everything: run as “nobody”, the file stays with root.
    if (spawnSync('setpriv', ['--version']).status !== 0) {
      t.skip('setpriv is missing');
      return;
    }
    fs.chmodSync(a.tmp, 0o755);
    execFileSync('chown', ['-R', '65534:65534', a.tmp]);
    fs.chownSync(secret, 0, 0);
    const script = path.join(a.tmp, 'backup.sh');
    for (const f of ['backup.sh', 'data-key-location.sh', 'env-setting.sh'])
      fs.copyFileSync(path.join(ROOT, 'scripts', 'ops', f), path.join(a.tmp, f));
    fs.chmodSync(script, 0o755);
    r = spawnSync('setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'sh', script, a.target], {
      cwd: a.work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(a.tmp, 'bin')}:${process.env.PATH}`,
        BACKUP_PLAINTEXT: 'yes',
        TMPDIR: a.tmp,
      },
      timeout: CALL_DEADLINE,
    });
  } else {
    fs.chmodSync(secret, 0o000);
    // The setup clears its folder first; then there is nothing left to restore.
    t.after(() => {
      if (fs.existsSync(secret)) fs.chmodSync(secret, 0o600);
    });
    r = a.lauf('backup.sh', [a.target], { BACKUP_PLAINTEXT: 'yes' });
  }
  assert.notEqual(r.status, 0, 'an unreadable file under data/ …');
  assert.match(r.stderr, /not completely readable \(data\/uploads\/fremd\.pdf\)/, r.stderr);
  assert.match(r.stderr, /root or with the UID of the service/);
  assert.deepEqual(fs.existsSync(a.target) ? fs.readdirSync(a.target) : [], [], 'abort before the dump');
});

// Counter-checks (measured 10.12.2026, each alone):
//   L  in backup.sh the fallback to BACKUP_KLARTEXT deleted (setting without old name) → red:
//      “settings from .env count, the older names too”
//   M  in data-key-location.sh app_data_dir back to a fixed ./data → red: “APP_DATA_DIR …”
//      (backup without the folder's files)
//   N  in restore.sh the --transform deleted → red: “APP_DATA_DIR …” (restored into ./data)
test('settings from .env count, the older names too', t => {
  const a = setup(t);
  fs.writeFileSync(path.join(a.work, '.env'), 'BACKUP_PLAINTEXT="yes"\n');
  const r = a.lauf('backup.sh', [a.target]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARNING: not encrypted/);
  fs.writeFileSync(path.join(a.work, '.env'), 'BACKUP_KLARTEXT=ja\n');
  const older = a.lauf('backup.sh', [path.join(a.tmp, 'ziel2')]);
  assert.equal(older.status, 0, older.stderr);
});

test('APP_DATA_DIR: backup and restore use that folder, the archive still names data/', async t => {
  for (const name of ['brickdata', 'data']) {
    await t.test(name, st => {
      const a = setup(st);
      const folder = path.join(a.tmp, 'nas', name);
      fs.mkdirSync(path.dirname(folder));
      fs.renameSync(path.join(a.work, 'data'), folder);
      fs.writeFileSync(path.join(a.work, '.env'), `APP_DATA_DIR=${folder}/\nBACKUP_PLAINTEXT=yes\n`);
      const r = a.lauf('backup.sh', [a.target]);
      assert.equal(r.status, 0, r.stderr);
      const files = fs.readdirSync(a.target);
      const data = path.join(a.target, files.find(n => n.startsWith('data_')) ?? '');
      const dump = path.join(a.target, files.find(n => n.startsWith('db_')) ?? '');
      assert.deepEqual(execFileSync('tar', ['tzf', data], { encoding: 'utf8' }).trim().split('\n').sort(), [
        'data/',
        'data/uploads/',
        'data/uploads/anleitung.pdf',
      ]);
      fs.rmSync(path.join(folder, 'uploads'), { recursive: true });
      const row = a.lauf('restore.sh', [dump, data], {}, 'yes\n');
      assert.equal(row.status, 0, row.stdout + row.stderr);
      assert.equal(fs.readFileSync(path.join(folder, 'uploads', 'anleitung.pdf'), 'utf8'), '%PDF-1.4 geheim');
      assert.equal(fs.existsSync(path.join(a.work, 'data')), false, 'restored into ./data');
    });
  }
});
