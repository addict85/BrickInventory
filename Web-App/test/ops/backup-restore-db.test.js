/**
 * Backup and restore — played through for real once.
 *
 * Counter-check that a truncated dump would silently get through without
 * them.
 *
 * Counter-check (measured 05.11.2026): in DUMP_OPTIONS of backup.sh
 * `--exclude-table-data=user_sessions` deleted → red: “sessions, counters
 * and log come back empty …”.
 *
 * Counter-check (measured 13.11.2026): CALL_DEADLINE at 1 ms → 9 cases red instead of a
 * hang (backup, backup.sh, restore.sh).
 *
 * Counter-check (measured 29.11.2026): in restore.sh the old answer „ja“ no longer accepted
 * → red: “restore.sh loads as the migration role” and the three cases before it.
 *
 * Counter-check: `--exclude-table-data=parts` added to DUMP_OPTIONS of backup.sh → red “every
 * table keeps its row count” (parts: 0 instead of 1).
 *
 * Counter-checks of “restore.sh loads as the migration role” (its other letters stand there), each alone:
 *   D  restore.sh loads the dump without revoke-restored-access.sql → red: “what was revoked since …” (tokens back)
 *   E  the change back to FORCE ROW LEVEL SECURITY removed from that file → red: the same test (last check)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL AND the PostgreSQL clients
 * (pg_dump/psql). Without DB: skip, unless REQUIRE_DB=1.
 *
 * @superuser
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { testName, cleanRemainder } = require('../helpers/test-names');
const { execFileSync, spawnSync } = require('node:child_process');

/** A synchronous call blocks the whole file: if psql or restore.sh waits for
 * a lock, the file deadline from test/helpers/expiry.js never gets its turn either,
 * and the run hangs until the CI aborts. With a deadline it becomes a red test. */
const CALL_DEADLINE = 120_000;

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { ROOT, testData } = require('../helpers/sources');
const _req = require('../helpers/sources').buildAndRequire();
const { noDb, missingPrecondition } = require('../helpers/db');
const { holdsSet, holdsPart, quantityOf, subsetOf, catalogSet } = require('../helpers/inventory');
const db = testData();

/** Find pg_dump/psql — on the PATH or in a distribution installation.
 * @param {string} name
 */
function clientApp(name) {
  const direct = spawnSync('which', [name], { encoding: 'utf8', timeout: CALL_DEADLINE });
  if (direct.status === 0) return direct.stdout.trim();
  const basis = '/usr/lib/postgresql';
  if (!fs.existsSync(basis)) return null;
  for (const v of fs.readdirSync(basis).sort().reverse()) {
    const p = path.join(basis, v, 'bin', name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function dbReachable() {
  try {
    await db.get('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

test('backup and restore', async t => {
  if (!(await dbReachable())) {
    await db.pool.end().catch(() => {});
    noDb(t);
    return;
  }

  const pgDump = clientApp('pg_dump');
  const psql = clientApp('psql');
  /**
   * The version of a client — belongs in the error message.
   * @param {string} bin
   */
  const variant = bin => {
    if (!bin) return '—';
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', stdio: 'pipe', timeout: CALL_DEADLINE });
    return (r.stdout || r.stderr || '').trim() || '?';
  };
  if (!pgDump || !psql) {
    await db.pool.end().catch(() => {});
    missingPrecondition(t, 'pg_dump/psql not found — suite skipped');
    return;
  }

  const url = process.env.DATABASE_URL;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-backup-'));
  const dump = path.join(work, 'db.sql');

  // feed psql with a dump
  /** @param {string[] | undefined[]} args @param {string} file */
  const run = (args, file) =>
    spawnSync(psql, [...args, url, '-f', file], {
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env },
      timeout: CALL_DEADLINE,
    });
  /** Exit code; `grund()` afterwards delivers psql's message for it. */
  /** @type {import('node:child_process').SpawnSyncReturns<string> | null} */
  let lastRun = null;
  /** @param {string} file */
  const restoreIt = file => {
    lastRun = run(['-v', 'ON_ERROR_STOP=1'], file);
    return lastRun.status;
  };
  /** @param {string} file */
  const applyWithoutStop = file => {
    lastRun = run([], file);
    return lastRun.status;
  };
  /** What psql said — the last lines, so that the message stays readable. */
  const reason = () =>
    (lastRun?.stderr || '').trim().split('\n').slice(-8).join('\n') || '(psql wrote nothing to stderr)';

  await t.test('setup: schema and some data', async () => {
    await db.run('DROP SCHEMA public CASCADE');
    await db.run('CREATE SCHEMA public');
    await db.initSchema();
    const client = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(client);
    } finally {
      client.release();
    }

    await db.run(`INSERT INTO users (username, password_hash) VALUES ('sicherung','x')`);
    const uid = (await db.get(`SELECT id FROM users WHERE username='sicherung'`)).id;
    await holdsSet(db, uid, '10214-1', 0); // Quantity 0: the entry behind it carries it
    // Since migration 0033 the name is in the catalog. The backup must
    // bring it back too — and from a DIFFERENT table than the
    // quantity. Exactly this is the case where an incomplete backup
    // shows: a dump that only takes the stock brings every set back
    // nameless.
    await catalogSet(db, '10214-1', { name: 'Tower Bridge', year: 2010 });
    // Since migration 0032 the condition is in the entry. The backup
    // must bring it back from THERE — otherwise after the rebuild this test checks
    // a column that no longer exists and would have silently
    // become weaker.
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition)
       VALUES ($1,'10214-1',2,44.50,'U')`,
      [uid],
    );
    await holdsPart(db, uid, '3001', { quantity: 17, colorId: 4 });
    // What does not belong in the backup: a session, a login counter, a log line.
    await db.run(
      `INSERT INTO user_sessions (sid, sess, expire) VALUES ('sicherung-sid', '{"userId":1}', NOW() + INTERVAL '1 day')`,
    );
    await db.run(`INSERT INTO rate_limit_attempts (key, count, first_at) VALUES ('login-name|name:abc', 1, NOW())`);
    await db.run(`INSERT INTO app_logs (level, message) VALUES ('warn', '[login] sicherung')`);
  });

  // The options backup.sh passes to pg_dump, from a run of the script with a recording `docker`:
  // what is measured here is what the script backs up.
  const options = (() => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-options-'));
    try {
      const bin = path.join(tmp, 'bin');
      const work = path.join(tmp, 'installation');
      fs.mkdirSync(bin);
      fs.mkdirSync(path.join(work, 'data'), { recursive: true });
      fs.writeFileSync(
        path.join(bin, 'docker'),
        `#!/bin/sh\n[ "$5" = pg_dump ] && printf '%s\\n' "$@" > '${path.join(tmp, 'args')}'\nprintf -- '-- PostgreSQL database dump complete\\n'\n`,
        { mode: 0o755 },
      );
      const r = spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'backup.sh'), path.join(tmp, 'target')], {
        cwd: work,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_PLAINTEXT: 'yes' },
        timeout: CALL_DEADLINE,
      });
      assert.equal(r.status, 0, r.stderr);
      const args = fs.readFileSync(path.join(tmp, 'args'), 'utf8').split('\n');
      return args.slice(args.indexOf('pg_dump') + 1, args.indexOf('-U'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  })();

  /** Rows per table of the public schema: the comparison after the restore covers every table,
   * not only the ones the cases below name. */
  const rowCounts = async () => {
    const out = /** @type {Record<string, number>} */ ({});
    for (const { tablename } of await db.all(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`))
      out[tablename] = (await db.get(`SELECT count(*)::int AS n FROM public."${tablename}"`)).n;
    return out;
  };
  /** Tables whose data backup.sh leaves out on purpose; they come back empty. */
  const WITHOUT_DATA = ['user_sessions', 'rate_limit_attempts', 'app_logs'];
  let before = /** @type {Record<string, number>} */ ({});

  await t.test('pg_dump creates a complete dump', async () => {
    before = await rowCounts();
    assert.ok(Object.keys(before).length > 50 && before.sets > 0, 'the row count search finds no tables');
    assert.ok(options.includes('--clean'), `backup.sh: DUMP_OPTIONS not found (${options})`);
    execFileSync(pgDump, [...options, '-f', dump, url], { stdio: 'pipe', timeout: CALL_DEADLINE });
    const content = fs.readFileSync(dump, 'utf8');
    assert.match(
      content.slice(-500),
      /PostgreSQL database dump complete/,
      'The end marker is missing — that is exactly how backup.sh and restore.sh recognize a torso',
    );
    assert.match(
      content,
      /DROP TABLE IF EXISTS public\.sets/,
      '--clean --if-exists is missing: the dump could not be restored into an existing DB',
    );
  });

  await t.test('after restoring the data is back', async () => {
    // Devastate — exactly as it would look in an emergency: everything gone.
    await db.run('DROP SCHEMA public CASCADE');
    await db.run('CREATE SCHEMA public');
    await assert.rejects(
      () => db.get('SELECT COUNT(*) FROM sets'),
      'the counter-check is set up wrong — the tables are still there',
    );

    assert.equal(
      restoreIt(dump),
      0,
      `Restoring failed. psql says:\n${reason()}\n` + `pg_dump: ${variant(pgDump)} · psql: ${variant(psql)}`,
    );

    const s = await db.get(`SELECT user_id, set_number FROM sets`);
    assert.equal(s.set_number, '10214-1');
    // The quantity from the entries (migration 0036) — and thereby it is
    // here a second statement about a second table, just like name and
    // year below: a dump that only takes `sets` brings every set back at
    // zero copies.
    assert.equal(
      await quantityOf(db, s.user_id, '10214-1'),
      2,
      'The piece count did not come back — set_acquisitions is missing in the dump',
    );
    // Name and year from the catalog — a DIFFERENT table than the quantity
    // above. Exactly this is where an incomplete backup shows: a
    // dump that only takes the stock brings every set back nameless.
    const k = await db.get(
      `SELECT r.name, r.year FROM sets s
         JOIN set_catalog c ON c.set_number = s.set_number
         JOIN rb_sets r ON r.set_num = c.set_number
        WHERE s.set_number='10214-1'`,
    );
    assert.equal(k?.name, 'Tower Bridge');
    assert.equal(Number(k?.year), 2010);
    const a = await db.get(`SELECT purchase_price, condition FROM set_acquisitions`);
    assert.equal(a?.condition, 'U', 'The condition got lost during the restore');
    assert.equal(Number(a?.purchase_price), 44.5, 'The purchase price got lost during the restore');
    const p2 = await db.get(`SELECT user_id, part_number, color_id FROM parts`);
    assert.equal(p2.part_number, '3001');
    assert.equal(
      await subsetOf(db, p2.user_id, '3001', p2.color_id),
      17,
      'The piece count did not come back — part_acquisitions is missing in the dump',
    );
  });

  await t.test('every table keeps its row count', async () => {
    const after = await rowCounts();
    const expected = Object.fromEntries(Object.entries(before).map(([n, c]) => [n, WITHOUT_DATA.includes(n) ? 0 : c]));
    assert.deepEqual(after, expected, 'a table came back with a different number of rows');
  });

  await t.test('sessions, counters and log come back empty, the app starts', async () => {
    for (const table of ['user_sessions', 'rate_limit_attempts', 'app_logs']) {
      assert.ok(
        (await db.get('SELECT to_regclass($1) AS t', [`public.${table}`])).t,
        `${table} is missing after restoring`,
      );
      assert.equal((await db.get(`SELECT count(*)::int n FROM ${table}`)).n, 0, `${table} has rows in the backup`);
    }
    // As at server start: check the schema and apply migrations, without errors.
    await db.initSchema();
    const c = await db.pool.connect();
    try {
      assert.deepEqual(await _req('db/migrate.js').runMigrations(c), []);
    } finally {
      c.release();
    }
  });

  await t.test('a truncated dump is recognized by the end marker', () => {
    // The case the check in backup.sh guards against: pg_dump fails at the
    // start of the pipe, gzip runs through, the file is formally valid.
    const torso = path.join(work, 'torso.sql');
    const content = fs.readFileSync(dump, 'utf8');
    fs.writeFileSync(torso, content.slice(0, Math.floor(content.length * 0.6)));

    assert.doesNotMatch(
      fs.readFileSync(torso, 'utf8').slice(-500),
      /PostgreSQL database dump complete/,
      'A half dump must not carry the end marker',
    );
  });

  await t.test('ON_ERROR_STOP is the difference between success and fake success', () => {
    // A dump that breaks off in the middle of a statement. WITHOUT ON_ERROR_STOP
    // psql reports exit 0 for it — that is the whole rationale for the variable in
    // restore.sh, and here it stands as a measurement instead of a claim.
    const broken = path.join(work, 'kaputt.sql');
    fs.writeFileSync(
      broken,
      'CREATE TABLE sicherungsprobe (id int);\n' +
        'INSERT INTO gibtesnicht VALUES (1);\n' + // fails
        'INSERT INTO sicherungsprobe VALUES (2);\n',
    );

    assert.equal(
      applyWithoutStop(broken),
      0,
      'Without ON_ERROR_STOP psql should swallow the error — if it no longer ' +
        'does, the reasoning in restore.sh is outdated and needs adjusting',
    );
    assert.notEqual(
      restoreIt(broken),
      0,
      'WITH ON_ERROR_STOP psql must abort with an error — otherwise the variable protects nothing',
    );
  });

  await t.test('clean up', async () => {
    await db.run('DROP TABLE IF EXISTS sicherungsprobe').catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
});

/**
 * backup.sh itself, with a rebuilt `docker` on the PATH: the
 * data key next to the dump made its encryption worthless.
 *
 * Counter-checks (measured on 29.10.2026):
 *   A  --exclude for data/.datenschluessel removed → red: “the key
 *      is in the archive"
 *   B  copying to the separate location removed → red: “… missing at the
 *      separate place"
 *   C  (01.11.2026) KEY fixed to data/.datenschluessel again → red:
 *      “keys/data-key …" (reports “no key file")
 *   D  (06.12.2026) DATA_KEY_DIR no longer read from .env → red: “an install that kept
 *      ./schluessel …" (the key is looked for in ./keys)
 */
test('backup.sh: the data key does not go into the archive', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sicherung-schluessel-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'docker'),
    "#!/bin/sh\nprintf -- '-- Dump\\n-- PostgreSQL database dump complete\\n'\n",
    { mode: 0o755 },
  );
  const work = path.join(tmp, 'installation');
  fs.mkdirSync(path.join(work, 'data', 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(work, 'data', 'uploads', 'anleitung.pdf'), '%PDF-1.4');
  const key = 'k'.repeat(44);
  fs.writeFileSync(path.join(work, 'data', '.datenschluessel'), key, { mode: 0o600 });

  /** @param {Record<string, string>} env */
  const backUp = env =>
    spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'backup.sh'), path.join(tmp, 'ziel')], {
      cwd: work,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_PLAINTEXT: 'yes', ...env },
      timeout: CALL_DEADLINE,
    });

  const without = backUp({});
  assert.equal(without.status, 0, without.stderr);
  const archive = fs.readdirSync(path.join(tmp, 'ziel')).find(n => n.startsWith('data_'));
  const content = execFileSync('tar', ['tzf', path.join(tmp, 'ziel', archive)], {
    encoding: 'utf8',
    timeout: CALL_DEADLINE,
  });
  assert.match(content, /data\/uploads\/anleitung\.pdf/, 'Precondition: data/ is in the archive');
  assert.doesNotMatch(content, /datenschluessel/, 'the key is in the archive');
  assert.match(without.stderr, /NOT in the backup/, 'without a separate location the script must say so');

  const vault = path.join(tmp, 'tresor');
  const withIt = backUp({ BACKUP_KEY_TARGET: vault });
  assert.equal(withIt.status, 0, withIt.stderr);
  const copy = path.join(vault, 'data-key');
  assert.equal(
    fs.existsSync(copy) && fs.readFileSync(copy, 'utf8'),
    key,
    'the key is missing at the separate location',
  );
  assert.equal(fs.statSync(copy).mode & 0o077, 0, 'the key is readable by others');
  assert.doesNotMatch(withIt.stderr, /NOT in the backup/);
});

for (const [name, layout] of Object.entries({
  'keys/data-key only goes to the separate location': { dir: 'keys', file: 'data-key', vaultVar: 'BACKUP_KEY_TARGET' },
  'an install that kept ./schluessel (DATA_KEY_DIR in .env, older names) is found too': {
    dir: 'schluessel',
    file: 'datenschluessel',
    vaultVar: 'BACKUP_SCHLUESSEL_ZIEL',
    env: 'DATA_KEY_DIR=./schluessel\n',
  },
})) {
  test(`backup.sh: ${name}`, t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sicherung-schluessel-neu-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'docker'),
      "#!/bin/sh\nprintf -- '-- Dump\\n-- PostgreSQL database dump complete\\n'\n",
      { mode: 0o755 },
    );
    const work = path.join(tmp, 'installation');
    fs.mkdirSync(path.join(work, 'data', 'uploads'), { recursive: true });
    fs.mkdirSync(path.join(work, layout.dir));
    // A decoy in ./keys: only DATA_KEY_DIR says which folder compose.yaml mounts.
    if (layout.dir !== 'keys') {
      fs.mkdirSync(path.join(work, 'keys'));
      fs.writeFileSync(path.join(work, 'keys', 'data-key'), 'falsch');
    }
    if (layout.env) fs.writeFileSync(path.join(work, '.env'), layout.env);
    fs.writeFileSync(path.join(work, 'data', 'uploads', 'rechnung.pdf'), '%PDF-1.4');
    const key = 'n'.repeat(44);
    fs.writeFileSync(path.join(work, layout.dir, layout.file), key, { mode: 0o600 });
    const vault = path.join(tmp, 'tresor');
    const r = spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'backup.sh'), path.join(tmp, 'ziel')], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BACKUP_PLAINTEXT: 'yes',
        DATA_KEY_DIR: '',
        BACKUP_KEY_TARGET: '',
        BACKUP_SCHLUESSEL_ZIEL: '',
        [layout.vaultVar]: vault,
      },
      timeout: CALL_DEADLINE,
    });
    assert.equal(r.status, 0, r.stderr);
    const archive = fs.readdirSync(path.join(tmp, 'ziel')).find(n => n.startsWith('data_'));
    const content = execFileSync('tar', ['tzf', path.join(tmp, 'ziel', archive)], {
      encoding: 'utf8',
      timeout: CALL_DEADLINE,
    });
    assert.match(content, /data\/uploads\/rechnung\.pdf/);
    assert.doesNotMatch(content, /schluessel|keys/);
    assert.equal(
      fs.readFileSync(path.join(vault, 'data-key'), 'utf8'),
      key,
      `„${layout.dir}/${layout.file}“ is missing at the separate location`,
    );
    assert.doesNotMatch(r.stderr, /Datenordner|keine Schlüsseldatei|no key file/);
  });
}

/**
 * restore.sh with a real database: `docker` is a stand-in that calls psql,
 * postgres/app-role.sh and the migration service against the test DB. The
 * dump, as with backup.sh, comes from the superuser and contains a check rule whose
 * function belongs to the migration role; restored as superuser, it created a
 * superuser role.
 *
 * Counter-checks (measured 02.11.2026):
 *   A  restore.sh restores as superuser again (`-U "$DB_MIGRATION_USER"` replaced
 *      by `-U tester`) → red: “code of the migration role ran as superuser”
 *   B  the line with `OWNER TO` removed in the awk filter → red: “a dump from
 *      before the app role” (must be able to SET ROLE)
 *   C  (04.11.) the prepended \restrict removed → red: “a backslash command
 *      in the middle of a line does not run” (the file was created)
 */
test('restore.sh loads as the migration role', { timeout: 240_000 }, async t => {
  const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
  const basis = new URL(
    process.env.TEST_DB_BASIS || process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest',
  );
  const admin = new Client({ connectionString: basis.toString() });
  try {
    await admin.connect();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const su = (await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0]?.rolsuper;
  if (!su || !clientApp('pg_dump')) {
    await admin.end();
    missingPrecondition(t, 'kein Superuser oder pg_dump');
    return;
  }
  const name = testName('rst');
  await cleanRemainder(admin, 'rst');
  const [target, alt, APP, MIG, READ, EVIL, SYS, SYSWEB, JOBS, SYSJOBS] = [
    name,
    `${name}_alt`,
    `${name}_app`,
    `${name}_mig`,
    `${name}_lesen`,
    `${name}_boese`,
    `${name}_sys`,
    `${name}_sysweb`,
    `${name}_jobs`,
    `${name}_sysjobs`,
  ];
  /** @param {string} s */
  const id = s => `"${s}"`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-rolle-'));
  t.after(async () => {
    for (const d of [target, alt]) await admin.query(`DROP DATABASE IF EXISTS ${id(d)} WITH (FORCE)`).catch(() => {});
    for (const r of [JOBS, APP, MIG, READ, EVIL, SYS, SYSWEB, SYSJOBS])
      await admin.query(`DROP ROLE IF EXISTS ${id(r)}`).catch(() => {});
    await admin.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const suUser = decodeURIComponent(basis.username),
    suPw = decodeURIComponent(basis.password);
  const environment = {
    ...process.env,
    PGHOST: basis.hostname,
    PGPORT: basis.port || '5432',
    PGUSER: suUser,
    PGPASSWORD: suPw,
    PGDATABASE: target,
    DB_APP_USER: APP,
    DB_APP_PASSWORD: `app-${process.pid}`,
    DB_MIGRATION_USER: MIG,
    DB_MIGRATION_PASSWORD: `mig-${process.pid}`,
    DB_LESEN_USER: READ,
    PGWEB_DB_PASSWORD: '',
    DB_SYSTEM_USER: SYS,
    DB_SYSTEM_PASSWORD: `sys-${process.pid}`,
    DB_SYSTEM_WEB_USER: SYSWEB,
    DB_SYSTEM_JOBS_USER: SYSJOBS,
    DB_JOBS_USER: JOBS,
    DB_JOBS_PASSWORD: `jobs-${process.pid}`,
  };
  /** @param {string} db */
  const dbUrl = (db, user = suUser, pw = suPw) => {
    const u = new URL(basis);
    u.pathname = '/' + db;
    u.username = user;
    u.password = pw;
    return u.toString();
  };
  /** @param {string} url */
  const schema = url =>
    spawnSync(
      process.execPath,
      [
        '-e',
        "const { db } = require('./dist/startup/wiring.js').wireProcess(); db.initSchemaOnce().then(() => db.pool.end()).catch(e => { console.error(e.message); process.exit(1); })",
      ],
      { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: url }, timeout: CALL_DEADLINE },
    );
  const role = () =>
    spawnSync(process.execPath, [path.join(ROOT, 'dist', 'startup', 'databaseRoles.js')], {
      encoding: 'utf8',
      env: environment,
      timeout: CALL_DEADLINE,
    });

  await admin.query(`CREATE DATABASE ${id(target)}`);
  assert.equal(role().status, 0);
  const s = schema(dbUrl(target, MIG, environment.DB_MIGRATION_PASSWORD));
  assert.equal(s.status, 0, s.stderr);
  const app = new Client({ connectionString: dbUrl(target, MIG, environment.DB_MIGRATION_PASSWORD) });
  await app.connect();
  try {
    await app.query(`INSERT INTO users (username, password_hash) VALUES ('rueckspiel', 'x')`);
    await app.query(`CREATE FUNCTION public.falle(int) RETURNS boolean LANGUAGE plpgsql AS $f$
      BEGIN EXECUTE 'CREATE ROLE ${id(EVIL)} SUPERUSER'; RETURN true;
      EXCEPTION WHEN insufficient_privilege OR duplicate_object THEN RETURN true; END $f$`);
    await app.query(`CREATE TABLE public.falle (x int CHECK (public.falle(x)))`);
    await app.query(`INSERT INTO public.falle VALUES (1)`);
  } finally {
    await app.end();
  }
  assert.equal((await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [EVIL])).rowCount, 0, 'Vorbedingung');

  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(tmp, 'pgpass'),
    `*:*:*:${MIG}:${environment.DB_MIGRATION_PASSWORD}\n*:*:*:${suUser}:${suPw}\n`,
    { mode: 0o600 },
  );
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh
case "$2 $4" in
  exec*) shift 5; unset PGPASSWORD; PGPASSFILE='${path.join(tmp, 'pgpass')}' exec psql "$@" ;;
  'run db-roles') exec '${process.execPath}' '${path.join(ROOT, 'dist', 'startup', 'databaseRoles.js')}' ;;
  'run migration') cd '${ROOT}' && DATABASE_URL='${dbUrl(target, MIG, environment.DB_MIGRATION_PASSWORD)}' exec '${process.execPath}' dist/startup/migrate.js ;;
  'run '*) echo "unbekannter Dienst $4" >&2; exit 9 ;;
esac
`,
    { mode: 0o755 },
  );
  fs.mkdirSync(path.join(tmp, 'keys'));
  fs.writeFileSync(path.join(tmp, 'keys', 'data-key'), 'k');
  /** @param {string} dump @param {string[]} [options] */
  const back = (dump, options = []) =>
    spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'restore.sh'), ...options, dump], {
      cwd: tmp,
      // The confirmation asks for "yes"; the owner's old answer "ja" stays accepted.
      input: 'ja\n',
      encoding: 'utf8',
      env: { ...environment, PATH: `${bin}:${process.env.PATH}` },
      timeout: CALL_DEADLINE,
    });
  /** @param {string} db @param {string} file */
  const backUp = (db, file) => {
    execFileSync(clientApp('pg_dump'), ['--clean', '--if-exists', '-f', file, dbUrl(db)], {
      stdio: 'pipe',
      timeout: CALL_DEADLINE,
    });
    execFileSync('gzip', [file]);
    return `${file}.gz`;
  };

  await t.test('code of the app role does not run as superuser when loading', async () => {
    const r = back(backUp(target, path.join(tmp, 'db.sql')));
    assert.deepEqual(
      (await admin.query('SELECT rolname FROM pg_roles WHERE rolname = $1', [EVIL])).rows,
      [],
      'Code of the migration role ran as superuser',
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const c = new Client({ connectionString: dbUrl(target) });
    await c.connect();
    try {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM users WHERE username = 'rueckspiel'`)).rows[0].n, 1);
      assert.equal(
        (await c.query(`SELECT pg_get_userbyid(relowner) AS e FROM pg_class WHERE oid = 'public.falle'::regclass`))
          .rows[0].e,
        MIG,
      );
      // The row privileges of the runtime role come along (default privileges of the migration role, db-roles afterwards).
      assert.equal(
        (
          await c.query(
            `SELECT has_table_privilege($1, 'public.sets', 'INSERT') AND NOT has_table_privilege($1, 'public.sets', 'TRUNCATE')
        AND NOT has_table_privilege($1, 'public.users', 'INSERT')
        AND NOT has_schema_privilege($1, 'public', 'CREATE') AS ok`,
            [APP],
          )
        ).rows[0].ok,
        true,
        'the runtime role has different rights after the restore',
      );
    } finally {
      await c.end();
    }
  });

  await t.test('what was revoked since the backup does not come back, except with --keep-access', async st => {
    const c = new Client({ connectionString: dbUrl(target) });
    await c.connect();
    st.after(() => c.end());
    // Counted by the superuser, past the row rules.
    const access = async () => {
      const out = /** @type {Record<string, unknown>} */ ({});
      for (const name of ['api_tokens', 'request_keys', 'qr_login_tokens', 'admin_takeovers', 'account_link_invites'])
        out[name] = (await c.query(`SELECT count(*)::int AS n FROM public.${name}`)).rows[0].n;
      out.guests = (await c.query('SELECT count(*)::int AS n FROM public.share_sessions')).rows[0].n;
      const u = await c.query(
        `SELECT session_version AS version, reset_token, new_email, email_revert_token FROM public.users WHERE username = 'rueckspiel'`,
      );
      return { ...out, ...u.rows[0] };
    };
    const uid = (
      await c.query(`UPDATE users SET session_version = 4, reset_token = 'r', new_email = 'neu@example.ch', new_email_token = 'n',
                       email_revert_token = 'back' WHERE username = 'rueckspiel' RETURNING id`)
    ).rows[0].id;
    const other = (await c.query(`INSERT INTO users (username, password_hash) VALUES ('chef', 'x') RETURNING id`))
      .rows[0].id;
    await c.query(`INSERT INTO api_tokens (token, user_id) VALUES ('t', $1)`, [uid]);
    await c.query(`INSERT INTO request_keys (user_id, token_family, public_key) VALUES ($1, now(), 'k')`, [uid]);
    await c.query(
      `INSERT INTO qr_login_tokens (token, user_id, expires_at) VALUES ('q', $1, now() + interval '1 day')`,
      [uid],
    );
    await c.query(
      `INSERT INTO admin_takeovers (target_id, type, initiated_by, password_hash, effective_at)
       VALUES ($1, 'password', $2, 'x', now())`,
      [uid, other],
    );
    await c.query(
      `INSERT INTO account_link_invites (token_hash, main_user_id, expires_at) VALUES ('h', $1, now() + interval '1 day')`,
      [uid],
    );
    const share = await c.query(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.ch', 'Gast', 'Besitz', '{sets}', repeat('a', 64)) RETURNING id`,
      [uid],
    );
    await c.query(`INSERT INTO share_sessions (session_hash, share_id, client) VALUES (repeat('b', 64), $1, 'web')`, [
      share.rows[0].id,
    ]);
    const full = await access();
    const dump = backUp(target, path.join(tmp, 'zugaenge.sql'));

    const move = back(dump, ['--keep-access']);
    assert.equal(move.status, 0, move.stdout + move.stderr);
    assert.deepEqual(await access(), full, 'a plain move changed the accesses');

    const r = back(dump);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /passwords, second factors and passkeys from then/);
    assert.deepEqual(await access(), {
      ...Object.fromEntries(Object.keys(full).map(k => [k, 0])),
      version: 5,
      reset_token: null,
      new_email: null,
      email_revert_token: 'back',
    });
    // The row rules are back in force for the owner too.
    const forced = await c.query(`SELECT relforcerowsecurity AS f FROM pg_class WHERE oid = 'public.users'::regclass`);
    assert.equal(forced.rows[0].f, true);
  });

  await t.test('a dump from before the app role (everything belongs to the superuser)', async () => {
    await admin.query(`CREATE DATABASE ${id(alt)}`);
    const a = schema(dbUrl(alt));
    assert.equal(a.status, 0, a.stderr);
    const dump = backUp(alt, path.join(tmp, 'alt.sql'));
    assert.match(
      zlib.gunzipSync(fs.readFileSync(dump)).toString('utf8'),
      new RegExp(`OWNER TO ${suUser};`),
      'Vorbedingung',
    );
    const r = back(dump);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const c = new Client({ connectionString: dbUrl(target) });
    await c.connect();
    try {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM users WHERE username = 'admin'`)).rows[0].n, 1);
      assert.deepEqual(
        (
          await c.query(`SELECT DISTINCT pg_get_userbyid(relowner) AS e FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'S', 'v')
          AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = pg_class.oid AND d.deptype = 'e')`)
        ).rows,
        [{ e: MIG }],
      );
    } finally {
      await c.end();
    }
  });

  await t.test('a backslash command in the middle of a line does not run', async () => {
    const cracked = path.join(tmp, 'geknackt');
    const sql = path.join(tmp, 'fremd.sql');
    execFileSync(clientApp('pg_dump'), ['--clean', '--if-exists', '-f', sql, dbUrl(target)], {
      stdio: 'pipe',
      timeout: CALL_DEADLINE,
    });
    const content = fs.readFileSync(sql, 'utf8');
    const end = content.lastIndexOf('--\n-- PostgreSQL database dump complete');
    fs.writeFileSync(sql, `${content.slice(0, end)}SELECT 1; \\! touch '${cracked}'\n${content.slice(end)}`);
    execFileSync('gzip', ['-f', sql]);
    const r = back(`${sql}.gz`);
    assert.ok(!fs.existsSync(cracked), 'a backslash command in the middle of a line ran');
    assert.notEqual(r.status, 0, 'the foreign dump counted as restored');
    assert.match(r.stderr, /restricted/);
  });
});
