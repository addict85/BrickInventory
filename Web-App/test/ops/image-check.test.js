/**
 * scripts/ops/check-image.sh takes over app and Caddy image only after a passed
 * signature check and only as a digest; compose.yaml does not start without them.
 * The real script runs in a sandbox, `cosign` and `docker` are substitutes.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  in the script `cosign verify … || true` (error ignored) → red: “a
 *      failed check changes nothing”
 *   B  `--certificate-identity` to another workflow → red: “checked
 *      against docker-publish.yml on main”
 *   C  instead of the count only the first digest (`head -n1`) → red: “two different digests …”
 *   D  in compose.yaml for jobs again `addict85/brickinventory:latest` →
 *      red: “without BRICK_IMAGE compose does not start”
 *   E  (11.11.2026) the Caddy image not checked (`caddy=$CADDY_REPO:$tag`) → red:
 *      “… the digest lands in .env” (only one cosign call) and “if the
 *      check of the Caddy image fails …”
 *   F  (11.11.2026) for caddy again `brickinventory-caddy:2.11.8` with
 *      `pull_policy: build` → red: “without BRICK_IMAGE and CADDY_IMAGE …”
 *   G  (13.11.2026) the call of setup-secrets.sh deleted → red:
 *      “an update creates the new secret of the system role …”
 *   H  (15.11.2026) in the script only db_system_password checked → red:
 *      “… also that of the web system role …”
 *   I  (06.12.2026) the PostgreSQL image not checked (`postgres=$POSTGRES_REPO:$tag`) → red:
 *      “… the digest ends up in .env” and “if the check of the PostgreSQL image fails …”;
 *      for db-grants again `image: postgres:18-alpine@sha256:…` → red: “without BRICK_IMAGE, …”
 *   J  (08.12.2026) in the script db_jobs_password not checked → red: “… and that of the jobs role …”
 *   K  in the script `SECRETS=$(secrets_dir)` replaced by `SECRETS=./secrets` → red: “an
 *      installation with only ./geheimnisse …” (db_jobs_password lands in an empty ./secrets)
 *   L  (18.12.2026) the call keep_legacy_key_dir deleted → red: “an installation with only ./schluessel
 *      …” (no DATA_KEY_DIR line); its `[ ! -e keys ]` dropped → red: “… with ./keys as well …”
 *   M  in the script the call `older "$new" "$old"` replaced by `false` → red: “an image older than the
 *      installed one …”; in older() the comparison of the build time dropped → red: the same test (second case)
 *   N  in the script the container of cosign started by tag instead of digest, or without its answer being
 *      checked (`|| true`) → red: “without cosign its container checks …”
 *   O  the comparison with package.json deleted → red: “files of another release are named”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const D1 = 'sha256:' + '1'.repeat(64),
  D2 = 'sha256:' + '2'.repeat(64),
  D3 = 'sha256:' + '3'.repeat(64);

/** cosignResponse: lines on stdout; cosignCode: end of the substitute; caddy…/postgres…: the same for those images.
 * @param {import('node:test').TestContext} t
 * @param {{ env?: string, cosignResponse?: string, cosignCode?: number, caddyResponse?: string, caddyCode?: number,
 *   postgresResponse?: string, postgresCode?: number, secret?: Record<string, string> | null, secretDir?: string,
 *   keyDirs?: string[], versions?: Record<string, [string, string]>, noCosign?: boolean, args?: string[],
 *   files?: string }} [o]  versions: image → release and build time, for images this machine holds;
 *   noCosign: only the container answers; files: the version in package.json of the folder
 */
function run(
  t,
  {
    env = 'BRICK_HOST=nas.lan\nBRICK_TAG=sha-1a2b3c4\nBRICK_IMAGE=alt\n',
    cosignResponse = '',
    cosignCode = 0,
    caddyResponse = signature(D2),
    caddyCode = 0,
    postgresResponse = signature(D3),
    postgresCode = 0,
    secret = null,
    secretDir = 'secrets',
    keyDirs = [],
    versions = {},
    noCosign = false,
    args = [],
    files,
  } = {},
) {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'image-pruefen-'));
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  const bin = path.join(location, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(location, '.env'), env, { mode: 0o600 });
  for (const dir of keyDirs) fs.mkdirSync(path.join(location, dir));
  if (secret) {
    fs.mkdirSync(path.join(location, secretDir), { mode: 0o700 });
    for (const [n, w] of Object.entries(secret)) fs.writeFileSync(path.join(location, secretDir, n), w);
  }
  if (files) fs.writeFileSync(path.join(location, 'package.json'), `{\n  "name": "x",\n  "version": "${files}"\n}\n`);
  fs.writeFileSync(
    noCosign ? path.join(location, 'cosign-container') : path.join(bin, 'cosign'),
    `#!/bin/sh\necho "$*" >> "${location}/cosign.args"
case "$2" in
  addict85/brickinventory-caddy:*) cat <<'X'\n${caddyResponse}\nX\n    exit ${caddyCode} ;;
  addict85/brickinventory-postgres:*) cat <<'X'\n${postgresResponse}\nX\n    exit ${postgresCode} ;;
esac
cat <<'X'\n${cosignResponse}\nX\nexit ${cosignCode}\n`,
    { mode: 0o755 },
  );
  const held = Object.entries(versions).map(
    ([image, [release, built]]) =>
      `  *" ${image} "*) [ "$1" != run ] || printf '%s' '${JSON.stringify({ version: 'v', release, built }, null, 2)}' ;;`,
  );
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh\necho "docker $*" >> "${location}/docker.log"
case "$*" in *sigstore/cosign*@sha256:*" verify "*) while [ "$1" != verify ]; do shift; done; exec "${location}/cosign-container" "$@" ;; esac
case " $* " in\n${held.join('\n')}\n  *" inspect "*) exit 1 ;;\nesac\n`,
    { mode: 0o755 },
  );
  const r = spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'check-image.sh'), ...args], {
    cwd: location,
    encoding: 'utf8',
    env: { PATH: noCosign ? `${bin}:${toolsOnly(location)}` : `${bin}:/usr/bin:/bin` },
  });
  /** @param {string} n */
  const read = n => (fs.existsSync(path.join(location, n)) ? fs.readFileSync(path.join(location, n), 'utf8') : '');
  return {
    code: r.status,
    log: r.stdout + r.stderr,
    env: read('.env'),
    cosign: read('cosign.args'),
    docker: read('docker.log'),
    rights: fs.statSync(path.join(location, '.env')).mode & 0o777,
    secret: (/** @type {string} */ n) => read(path.join('secrets', n)),
    hasSecrets: fs.existsSync(path.join(location, 'secrets')),
    legacySecret: (/** @type {string} */ n) => read(path.join('geheimnisse', n)),
  };
}
/** A PATH folder with the shell tools of the script, so that an installed cosign does not count.
 * @param {string} location */
function toolsOnly(location) {
  const dir = path.join(location, 'tools');
  fs.mkdirSync(dir);
  for (const w of ['sh', 'sed', 'tail', 'head', 'dirname', 'grep', 'sort', 'cat', 'rm', 'tr'])
    fs.symlinkSync(['/bin', '/usr/bin'].map(d => path.join(d, w)).find(f => fs.existsSync(f)) ?? w, path.join(dir, w));
  return dir;
}

/** @param {string} d */
function signature(d) {
  return JSON.stringify([{ critical: { image: { 'docker-manifest-digest': d } } }]);
}

test('checking happens against docker-publish.yml on main, the digest ends up in .env', t => {
  const r = run(t, { cosignResponse: signature(D1) });
  assert.equal(r.code, 0, r.log);
  /** @param {string} repo */
  const check = repo =>
    `verify ${repo}:sha-1a2b3c4 --certificate-identity ` +
    'https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main ' +
    '--certificate-oidc-issuer https://token.actions.githubusercontent.com';
  assert.deepEqual(r.cosign.trim().split('\n'), [
    check('addict85/brickinventory'),
    check('addict85/brickinventory-caddy'),
    check('addict85/brickinventory-postgres'),
  ]);
  assert.equal(
    r.env,
    `BRICK_HOST=nas.lan\nBRICK_TAG=sha-1a2b3c4\nBRICK_IMAGE=addict85/brickinventory@${D1}\n` +
      `CADDY_IMAGE=addict85/brickinventory-caddy@${D2}\n` +
      `POSTGRES_IMAGE=addict85/brickinventory-postgres@${D3}\n`,
  );
  assert.equal(r.rights, 0o600, '.env keeps its permissions');
  assert.match(
    r.docker,
    /^docker compose pull postgres db-roles db-grants keys data-permissions migration app jobs caddy-permissions caddy$/m,
  );
});

test('if the check of the PostgreSQL image fails, nothing changes either', t => {
  const prior = 'BRICK_HOST=nas.lan\nBRICK_IMAGE=alt\nCADDY_IMAGE=altcaddy\n';
  const r = run(t, { env: prior, cosignResponse: signature(D1), postgresCode: 1 });
  assert.equal(r.code, 1);
  assert.match(r.log, /signature check for addict85\/brickinventory-postgres:latest failed; nothing changed/);
  assert.equal(r.env, prior);
  assert.equal(r.docker, '', 'no pull');
});

test('if the check of the Caddy image fails, BRICK_IMAGE does not change either', t => {
  const prior = 'BRICK_HOST=nas.lan\nBRICK_IMAGE=alt\nCADDY_IMAGE=altcaddy\n';
  const r = run(t, { env: prior, cosignResponse: signature(D1), caddyCode: 1 });
  assert.equal(r.code, 1);
  assert.match(r.log, /signature check for addict85\/brickinventory-caddy:latest failed; nothing changed/);
  assert.equal(r.env, prior);
  assert.equal(r.docker, '', 'no pull');
});

test('a failed check changes nothing', t => {
  const prior = 'BRICK_HOST=nas.lan\nBRICK_IMAGE=alt\n';
  const r = run(t, { env: prior, cosignResponse: signature(D1), cosignCode: 1 });
  assert.equal(r.code, 1);
  assert.match(r.log, /signature check for addict85\/brickinventory:latest failed; nothing changed/);
  assert.equal(r.env, prior);
  assert.equal(r.docker, '', 'no pull');
});

test('two different digests or none: abort', t => {
  for (const response of [`${signature(D1)}\n${signature(D2)}`, '[]']) {
    const r = run(t, { cosignResponse: response });
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /exactly one checked digest/);
    assert.match(r.env, /^BRICK_IMAGE=alt$/m);
  }
});

test('without cosign its container checks, by digest, and a refusal counts', t => {
  const prior = 'BRICK_HOST=nas.lan\nBRICK_IMAGE=alt\n';
  const ok = run(t, { env: prior, cosignResponse: signature(D1), noCosign: true });
  assert.equal(ok.code, 0, ok.log);
  assert.match(ok.env, new RegExp(`^BRICK_IMAGE=addict85/brickinventory@${D1}$`, 'm'));
  assert.equal(ok.cosign.trim().split('\n').length, 3, 'all three images checked');
  const refused = run(t, { env: prior, cosignResponse: signature(D1), postgresCode: 1, noCosign: true });
  assert.equal(refused.code, 1);
  assert.equal(refused.env, prior);
  assert.doesNotMatch(refused.docker, /pull/);
});

const OLD_IMAGE = 'addict85/brickinventory@sha256:' + '9'.repeat(64);
const NEW_IMAGE = `addict85/brickinventory@${D1}`;

test('an image older than the installed one is refused, except with --allow-downgrade', t => {
  const env = `BRICK_HOST=nas.lan\nBRICK_IMAGE=${OLD_IMAGE}\n`;
  /** @param {[string, string]} installed @param {[string, string]} offered @param {string[]} [args] */
  const update = (installed, offered, args) =>
    run(t, {
      env,
      cosignResponse: signature(D1),
      versions: { [OLD_IMAGE]: installed, [NEW_IMAGE]: offered },
      ...(args ? { args } : {}),
    });
  const older = update(['2.10.0', '2026-12-20T10:00:00.000Z'], ['2.9.1', '2026-11-01T10:00:00.000Z']);
  assert.equal(older.code, 1, older.log);
  assert.match(older.log, /OLDER than the installed image: 2\.9\.1 .* instead of 2\.10\.0/);
  assert.equal(older.env, env);
  const sameRelease = update(['2.2.0', '2026-12-20T10:00:00.000Z'], ['2.2.0', '2026-12-19T10:00:00.000Z']);
  assert.equal(sameRelease.code, 1, 'an earlier build of the same release');
  const newer = update(['2.9.1', '2026-11-01T10:00:00.000Z'], ['2.10.0', '2026-12-20T10:00:00.000Z']);
  assert.equal(newer.code, 0, newer.log);
  assert.match(newer.env, new RegExp(`^BRICK_IMAGE=${NEW_IMAGE}$`, 'm'));
  const wanted = update(
    ['2.2.0', '2026-12-20T10:00:00.000Z'],
    ['2.1.0', '2026-11-01T10:00:00.000Z'],
    ['--allow-downgrade'],
  );
  assert.equal(wanted.code, 0, wanted.log);
  assert.match(wanted.log, /OLDER/);
});

test('files of another release are named', t => {
  const versions = /** @type {Record<string, [string, string]>} */ ({
    [NEW_IMAGE]: ['2.3.0', '2026-12-20T10:00:00.000Z'],
  });
  const other = run(t, { cosignResponse: signature(D1), versions, files: '2.2.0' });
  assert.equal(other.code, 0, other.log);
  assert.match(other.log, /files in this folder are version 2\.2\.0, the images 2\.3\.0[\s\S]*git checkout v2\.3\.0/);
  const same = run(t, { cosignResponse: signature(D1), versions, files: '2.3.0' });
  assert.doesNotMatch(same.log, /ATTENTION/);
});

test('without cosign and docker: abort with a hint', t => {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'image-pruefen-'));
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  const bin = toolsOnly(location);
  const r = spawnSync('/bin/sh', [path.join(ROOT, 'scripts', 'ops', 'check-image.sh')], {
    cwd: location,
    encoding: 'utf8',
    env: { PATH: bin },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /docker and cosign are missing/);
});

test('without BRICK_IMAGE, CADDY_IMAGE and POSTGRES_IMAGE compose does not start, with digest every service pulls them', t => {
  /** @param {Record<string, string | undefined>} env */
  const call = env =>
    spawnSync('docker', ['compose', '-f', path.join(ROOT, 'compose.yaml'), 'config', '--format', 'json'], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        BRICK_HOST: 'nas.lan',
        UPSTREAM_PROXY: 'none',
        ...env,
      },
    });
  const probe = call({ BRICK_IMAGE: 'x', CADDY_IMAGE: 'y', POSTGRES_IMAGE: 'z' });
  if (probe.error || (probe.status !== 0 && !/_IMAGE/.test(probe.stderr))) {
    if (process.env.CI) assert.fail(`docker compose in the CI run: ${probe.error?.message || probe.stderr}`);
    t.skip('no docker compose');
    return;
  }
  const without = call({ CADDY_IMAGE: 'y', POSTGRES_IMAGE: 'z' });
  assert.notEqual(without.status, 0);
  assert.match(without.stderr, /BRICK_IMAGE missing in \.env - run sh scripts\/ops\/check-image\.sh once/);
  const withoutCaddy = call({ BRICK_IMAGE: 'x', POSTGRES_IMAGE: 'z' });
  assert.notEqual(withoutCaddy.status, 0);
  assert.match(withoutCaddy.stderr, /CADDY_IMAGE missing in \.env - run sh scripts\/ops\/check-image\.sh once/);
  const withoutPostgres = call({ BRICK_IMAGE: 'x', CADDY_IMAGE: 'y' });
  assert.notEqual(withoutPostgres.status, 0);
  assert.match(withoutPostgres.stderr, /POSTGRES_IMAGE missing in \.env - run sh scripts\/ops\/check-image\.sh once/);
  const withIt = JSON.parse(
    call({
      BRICK_IMAGE: `addict85/brickinventory@${D1}`,
      CADDY_IMAGE: `addict85/brickinventory-caddy@${D2}`,
      POSTGRES_IMAGE: `addict85/brickinventory-postgres@${D3}`,
    }).stdout,
  );
  // Only what is signed is pulled; self-built only with `--build` and an own name.
  assert.deepEqual(
    Object.entries(withIt.services)
      .map(([n, d]) => `${n} ${d.image} ${d.pull_policy}`)
      .sort(),
    [
      ...['app', 'data-permissions', 'jobs', 'keys', 'migration'].map(
        n => `${n} addict85/brickinventory@${D1} missing`,
      ),
      ...['caddy', 'caddy-permissions'].map(n => `${n} addict85/brickinventory-caddy@${D2} missing`),
      ...['db-grants', 'db-roles', 'postgres'].map(n => `${n} addict85/brickinventory-postgres@${D3} missing`),
    ].sort(),
  );
});

test('an update creates the new secret of the system role, the others stay', t => {
  const previous = {
    db_password: 'su',
    db_app_password: 'app',
    db_migration_password: 'mig',
    session_secret: 's'.repeat(48),
  };
  const r = run(t, { cosignResponse: signature(D1), secret: previous });
  assert.equal(r.code, 0, r.log);
  assert.match(r.secret('db_system_password'), /^[0-9a-f]{48}$/);
  for (const [n, w] of Object.entries(previous)) assert.equal(r.secret(n), w, `${n} changed`);
  const without = run(t, { cosignResponse: signature(D1) });
  assert.equal(without.code, 0, without.log);
  assert.equal(without.hasSecrets, false, 'without „./secrets“ the update creates none');
});

test('an installation with only ./geheimnisse: the update keeps it, adds the missing secret there', t => {
  const previous = {
    db_password: 'su',
    db_app_password: 'app',
    db_migration_password: 'mig',
    session_secret: 's'.repeat(48),
  };
  const r = run(t, { cosignResponse: signature(D1), secret: previous, secretDir: 'geheimnisse' });
  assert.equal(r.code, 0, r.log);
  assert.equal(r.hasSecrets, false, 'a second folder „./secrets“ appeared');
  for (const [n, w] of Object.entries(previous)) assert.equal(r.legacySecret(n), w, `${n} changed`);
  assert.match(r.legacySecret('db_jobs_password'), /^[0-9a-f]{48}$/);
  assert.match(r.env, /^SECRETS_DIR=\.\/geheimnisse$/m);
});

test('an installation with only ./schluessel: the update points DATA_KEY_DIR at it, once', t => {
  const r = run(t, { cosignResponse: signature(D1), keyDirs: ['schluessel'] });
  assert.equal(r.code, 0, r.log);
  assert.equal(r.env.match(/^DATA_KEY_DIR=\.\/schluessel$/gm)?.length, 1, r.env);
  assert.match(r.log, /\.\/schluessel stays/);
  const set = run(t, {
    env: 'BRICK_HOST=nas.lan\nDATA_KEY_DIR=/srv/k\n',
    cosignResponse: signature(D1),
    keyDirs: ['schluessel'],
  });
  assert.doesNotMatch(set.env, /schluessel/, 'an own DATA_KEY_DIR stays alone');
});

test('… with ./keys as well, or without ./schluessel: no DATA_KEY_DIR line', t => {
  for (const keyDirs of [['keys', 'schluessel'], []]) {
    const r = run(t, { cosignResponse: signature(D1), keyDirs });
    assert.equal(r.code, 0, r.log);
    assert.doesNotMatch(r.env, /DATA_KEY_DIR/, keyDirs.join(','));
  }
});

test('… also that of the web system role, if only it is missing', t => {
  const previous = {
    db_password: 'su',
    db_app_password: 'app',
    db_migration_password: 'mig',
    db_system_password: 'sys',
    session_secret: 's'.repeat(48),
  };
  const r = run(t, { cosignResponse: signature(D1), secret: previous });
  assert.equal(r.code, 0, r.log);
  assert.match(r.secret('db_system_web_password'), /^[0-9a-f]{48}$/);
  for (const [n, w] of Object.entries(previous)) assert.equal(r.secret(n), w, `${n} changed`);
});

test('… and that of the jobs role, if only it is missing', t => {
  const previous = {
    db_password: 'su',
    db_app_password: 'app',
    db_migration_password: 'mig',
    db_system_password: 'sys',
    db_system_web_password: 'web',
    session_secret: 's'.repeat(48),
  };
  const r = run(t, { cosignResponse: signature(D1), secret: previous });
  assert.equal(r.code, 0, r.log);
  assert.match(r.secret('db_jobs_password'), /^[0-9a-f]{48}$/);
  for (const [n, w] of Object.entries(previous)) assert.equal(r.secret(n), w, `${n} changed`);
});

// Counter-check (20.12.2026, not yet run): db_system_jobs_password left out of check-image.sh → red here.
test('… and that of the jobs system role, if only it is missing', t => {
  const previous = {
    db_password: 'su',
    db_app_password: 'app',
    db_migration_password: 'mig',
    db_system_password: 'sys',
    db_system_web_password: 'web',
    db_jobs_password: 'jobs',
    session_secret: 's'.repeat(48),
  };
  const r = run(t, { cosignResponse: signature(D1), secret: previous });
  assert.equal(r.code, 0, r.log);
  assert.match(r.secret('db_system_jobs_password'), /^[0-9a-f]{48}$/);
  for (const [n, w] of Object.entries(previous)) assert.equal(r.secret(n), w, `${n} changed`);
});
