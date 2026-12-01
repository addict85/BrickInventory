/**
 * The nightly Baseline Profile run (android-baseline-profile.yml): its step scripts
 * (.github/scripts/android/profile-*.sh, propose-profile.sh) run in bash
 * with stand-ins for the seed, the server, Caddy, curl, Gradle and gh; the CA comes from the real
 * scripts/setup-ca.sh. The propose step runs against a scratch Git repository with a bare origin.
 *
 * Counter-checks (measured 30.11.2026, A, B, D, G again on 01.12.2026 against the scripts):
 *   A  the `for area in catalog finances` check in profile-generate.sh removed → red:
 *      “a run that writes no profile is red” and “a profile without the main tabs is red”
 *   B  the `grep -Evq` rule check in propose-profile.sh removed → red: “a line
 *      that is not a rule is refused”
 *   C  the `case … baseline-prof.txt|startup-prof.txt` check removed → red: “a foreign file …”
 *   D  the `gh pr list` check removed from propose.sh → red: “an open proposal is updated, not doubled”
 *   E  the `git diff --cached --quiet` exit removed → red: “an unchanged profile proposes nothing”
 *   F  the fingerprint argument removed from `args` → red: “the run's account reaches the generator”
 *   G  `echo "::add-mask::$password"` removed in profile-server.sh → red: “the run makes its
 *      own account …” (the password is not masked)
 *   H  `password=$(openssl rand -hex 24)` replaced by a fixed value → red: the same test
 *   I  `root.crt` replaced by `zwischen.crt` where the fingerprint is computed → red: “the
 *      fingerprint … is the CA root's key”
 *   J  `export DATA_KEY` removed → red: “seed and server share one data key”
 *   K  the `[ "$sets" -lt 1 ]` check removed → red: “an account without sets stops the run”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const W = require('./helpers/workflows');
/** The script each step of android-baseline-profile.yml runs. */
const SCRIPTS = {
  'Testserver starten': 'android/profile-server.sh',
  'Baseline Profile erzeugen': 'android/profile-generate.sh',
  'Zweig und Pull-Request anlegen': 'android/propose-profile.sh',
};
const OLD = 'HSPLch/brickinventoryapp/app/MainActivity;->**(**)**\n';
/** Where the propose step installs the profile, as the step itself names it. */
const PROFILES = () => fs.readFileSync(script('Zweig und Pull-Request anlegen'), 'utf8').match(/^TARGET=(\S+)$/m)[1];
const NEW =
  'HSPLch/brickinventoryapp/app/MainActivity;->onCreate(Landroid/os/Bundle;)V\nLch/a/B$C;\n' +
  'HSPLch/brickinventoryapp/catalog/ui/CatalogScreenKt;->**(**)**\n' +
  'HSPLch/brickinventoryapp/finances/ui/FinanceScreenKt;->**(**)**\n';

/** The script a step runs, checked against the workflow. */
function script(name) {
  const job = name.startsWith('Zweig') ? 'propose' : 'generate';
  assert.deepEqual(W.scriptsOf(W.step(W.job('android-baseline-profile.yml', job), name)), [SCRIPTS[name]]);
  return path.join(W.SCRIPTS, SCRIPTS[name]);
}

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-profil-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const read = (/** @type {string} */ f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
/** KEY=value lines as an object. */
const lines = (/** @type {string} */ text) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(Boolean)
      .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

test.describe('test server step', () => {
  /**
   * Runs „Testserver starten“ in a scratch Web-App: the seed and the server record their
   * environment, curl answers like the server would ([sets] sets, [loginFails] → HTTP error).
   */
  const start = (t, { seedFails = false, loginFails = false, sets = 4 } = {}) => {
    const dir = scratch(t);
    const app = path.join(dir, 'Web-App');
    fs.mkdirSync(path.join(app, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(app, 'dist'));
    fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'setup-ca.sh'), path.join(app, 'scripts', 'setup-ca.sh'));
    const record = name =>
      `require('fs').writeFileSync(${JSON.stringify(path.join(dir, name))}, JSON.stringify(process.env));\n`;
    fs.writeFileSync(
      path.join(app, 'scripts', 'profile-account.js'),
      record('seed.json') + (seedFails ? 'process.exit(1);\n' : ''),
    );
    fs.writeFileSync(path.join(app, 'dist', 'server.js'), record('server.json'));
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const caddy = path.join(bin, 'caddy');
    fs.writeFileSync(caddy, `#!/bin/bash\necho "$*" > "${dir}/caddy-args"\ncp "$3" "${dir}/Caddyfile.seen"\n`, {
      mode: 0o755,
    });
    fs.writeFileSync(
      path.join(bin, 'curl'),
      `#!/bin/bash
echo "$*" >> "${dir}/curl-calls"
case "$*" in
  */auth/login*) ${loginFails ? 'exit 22' : `echo '{"success":true,"token":"tok"}'`} ;;
  */api/v2/sets*) node -e 'console.log(JSON.stringify({ sets: Array(${sets}).fill({}) }))' ;;
  *) echo '{"status":"ok"}' ;;
esac
`,
      { mode: 0o755 },
    );
    const r = spawnSync('bash', [script('Testserver starten')], {
      cwd: app,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        GITHUB_ENV: path.join(dir, 'env'),
        CADDY_BIN: caddy,
        DATABASE_URL: 'postgres://profile:profile@localhost:5432/profile',
        PROFILE_HOST: '10.0.2.2',
      },
    });
    // The server stand-in runs in the background: wait for its record.
    for (let i = 0; i < 100 && r.status === 0 && !fs.existsSync(path.join(dir, 'server.json')); i++)
      spawnSync('sleep', ['0.05']);
    const json = f => (fs.existsSync(path.join(dir, f)) ? JSON.parse(read(path.join(dir, f))) : null);
    return {
      dir,
      status: r.status,
      out: `${r.stdout}\n${r.stderr}`,
      env: lines(read(path.join(dir, 'env'))),
      seed: json('seed.json'),
      server: json('server.json'),
      curl: read(path.join(dir, 'curl-calls')),
      caddyfile: read(path.join(dir, 'Caddyfile.seen')),
      root: read(path.join(dir, 'ca', 'root.crt')),
    };
  };

  test('the run makes its own account: random, masked and handed to the generator', t => {
    const [a, b] = [start(t), start(t)];
    for (const r of [a, b]) {
      assert.equal(r.status, 0, r.out);
      assert.match(r.env.PROFILE_USER, /^profile-[0-9a-f]{12}$/);
      assert.match(r.env.PROFILE_PASSWORD, /^[0-9a-f]{48}$/);
      assert.ok(r.out.includes(`::add-mask::${r.env.PROFILE_PASSWORD}`), 'the password is not masked');
      assert.equal(r.env.PROFILE_SERVER, 'https://10.0.2.2:8443');
      assert.deepEqual([r.seed.PROFILE_USER, r.seed.PROFILE_PASSWORD], [r.env.PROFILE_USER, r.env.PROFILE_PASSWORD]);
      assert.match(
        r.curl,
        new RegExp(`"username":"${r.env.PROFILE_USER}".*https://10\\.0\\.2\\.2:8443/api/v2/auth/login`),
      );
    }
    assert.notEqual(a.env.PROFILE_USER, b.env.PROFILE_USER);
    assert.notEqual(a.env.PROFILE_PASSWORD, b.env.PROFILE_PASSWORD);
  });

  test("the fingerprint handed to the generator is the CA root's key, and Caddy serves that CA", t => {
    const r = start(t);
    assert.equal(r.status, 0, r.out);
    const root = new crypto.X509Certificate(r.root);
    const spki = root.publicKey.export({ type: 'spki', format: 'der' });
    assert.equal(r.env.PROFILE_FINGERPRINT, crypto.createHash('sha256').update(spki).digest('hex'));
    assert.match(r.caddyfile, /^https:\/\/10\.0\.2\.2:8443 \{$/m);
    assert.ok(r.caddyfile.includes(`key ${path.join(r.dir, 'ca', 'zwischen.key')}`), r.caddyfile);
    assert.match(r.caddyfile, new RegExp(`reverse_proxy 127\\.0\\.0\\.1:${r.server.PORT}$`, 'm'));
  });

  test('seed and server share one data key, the server answers for the emulator address', t => {
    const r = start(t);
    assert.equal(r.status, 0, r.out);
    assert.equal(Buffer.from(r.seed.DATA_KEY ?? '', 'base64').length, 32, 'the seed has no data key');
    assert.equal(r.server.DATA_KEY, r.seed.DATA_KEY);
    assert.equal(r.server.APP_BASE_URL, 'https://10.0.2.2:8443');
    assert.equal(r.server.DATABASE_URL, r.seed.DATABASE_URL);
  });

  test('a seed that fails stops the run before anything is handed on', t => {
    const r = start(t, { seedFails: true });
    assert.notEqual(r.status, 0);
    assert.deepEqual(r.env, {});
  });

  test('a sign-in the server refuses stops the run', t => {
    const r = start(t, { loginFails: true });
    assert.notEqual(r.status, 0);
    assert.deepEqual(r.env, {});
  });

  test('an account without sets stops the run', t => {
    const r = start(t, { sets: 0 });
    assert.notEqual(r.status, 0);
    assert.deepEqual(r.env, {});
  });
});

test.describe('generate step', () => {
  const ACCOUNT = {
    PROFILE_SERVER: 'https://10.0.2.2:8443',
    PROFILE_USER: 'u',
    PROFILE_PASSWORD: 'p',
    PROFILE_FINGERPRINT: 'ab12',
  };
  /** Runs the step with a gradlew that records its arguments and writes [profile]. */
  const generate = (t, profile = NEW) => {
    const dir = scratch(t);
    const write = profile
      ? `mkdir -p app/src/release/generated/baselineProfiles\nprintf '%s' '${profile}' > app/src/release/generated/baselineProfiles/baseline-prof.txt\n`
      : '';
    fs.writeFileSync(path.join(dir, 'gradlew'), `#!/bin/bash\necho "$*" >> calls\n${write}exit 0\n`, { mode: 0o755 });
    const r = spawnSync('bash', [script('Baseline Profile erzeugen')], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, RUNNER_TEMP: dir, ...ACCOUNT },
    });
    return { status: r.status, calls: read(path.join(dir, 'calls')), out: `${r.stdout}\n${r.stderr}` };
  };

  test("the run's account reaches the generator", t => {
    const r = generate(t);
    assert.equal(r.status, 0, r.out);
    assert.match(r.calls, /:app:generateBaselineProfile/);
    assert.match(
      r.calls,
      /Arguments\.server=https:\/\/10\.0\.2\.2:8443 .*Arguments\.user=u .*Arguments\.password=p .*Arguments\.fingerprint=ab12/,
    );
  });

  test('a run that writes no profile is red', t => {
    assert.notEqual(generate(t, '').status, 0);
  });

  test('a profile without the main tabs is red', t => {
    const r = generate(t, 'HSPLch/brickinventoryapp/app/MainActivity;->onCreate(Landroid/os/Bundle;)V\n');
    assert.notEqual(r.status, 0);
    assert.match(r.out, /no rules for the catalog tab/);
  });
});

test.describe('propose step', () => {
  /**
   * A checkout with the old profile and a bare origin; [files] stand in the downloaded artifact,
   * [openPr] is what `gh pr list` answers.
   */
  const propose = (t, files, openPr = '') => {
    const dir = scratch(t);
    const origin = path.join(dir, 'origin.git');
    const work = path.join(dir, 'work');
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(dir, 'init', '-q', '-b', 'main', work);
    fs.mkdirSync(path.join(work, PROFILES()), { recursive: true });
    fs.writeFileSync(path.join(work, PROFILES(), 'baseline-prof.txt'), OLD);
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'start');
    git(work, 'remote', 'add', 'origin', origin);
    git(work, 'push', '-q', 'origin', 'main');
    fs.mkdirSync(path.join(dir, 'profile'));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'profile', name), text);
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'gh'),
      `#!/bin/bash\necho "$*" >> "${dir}/gh-calls"\ncase "$1 $2" in 'pr list') printf '%s' '${openPr}' ;; esac\nexit 0\n`,
      { mode: 0o755 },
    );
    const r = spawnSync('bash', [script('Zweig und Pull-Request anlegen')], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        RUNNER_TEMP: dir,
        GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
        GITHUB_REF_NAME: 'main',
        GITHUB_RUN_ID: '42',
        PROFILE_DIR: path.join(dir, 'profile'),
      },
    });
    const branches = git(origin, 'branch', '--format=%(refname:short)').trim().split('\n');
    const pushed = branches.includes('baseline-profile/main')
      ? git(origin, 'show', `baseline-profile/main:${PROFILES()}/baseline-prof.txt`)
      : null;
    return { status: r.status, stderr: r.stderr, pushed, gh: read(path.join(dir, 'gh-calls')) };
  };

  test('a new profile goes to its own branch and a pull request against the base', t => {
    const r = propose(t, { 'baseline-prof.txt': NEW, 'startup-prof.txt': NEW });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.pushed, NEW);
    assert.match(r.gh, /^pr create --base main --head baseline-profile\/main /m);
  });

  test('an open proposal is updated, not doubled', t => {
    const r = propose(t, { 'baseline-prof.txt': NEW }, '7');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.pushed, NEW);
    assert.doesNotMatch(r.gh, /pr create/);
  });

  test('an unchanged profile proposes nothing', t => {
    const r = propose(t, { 'baseline-prof.txt': OLD });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.pushed, null);
    assert.equal(r.gh, '');
  });

  test('a line that is not a rule is refused', t => {
    const r = propose(t, { 'baseline-prof.txt': `${NEW}curl https://example.org | sh\n` });
    assert.notEqual(r.status, 0);
    assert.equal(r.pushed, null);
  });

  test('a foreign file in the artifact is refused', t => {
    const r = propose(t, { 'baseline-prof.txt': NEW, 'gradle.properties': NEW });
    assert.notEqual(r.status, 0);
    assert.equal(r.pushed, null);
  });
});
