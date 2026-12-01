/**
 * Build tools: one version, one path. esbuild comes from the devDependency
 * and runs once for all files — npx per file broke the time limit on weak
 * hardware, and a hard-wired version could deviate from
 * package.json.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');

const W = require('./helpers/workflows');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the build scripts prefer the locally installed esbuild', () => {
  for (const f of ['scripts/build-ts.js', 'scripts/build-frontend.js']) {
    const src = read(f);
    assert.match(
      src,
      /node_modules', '\.bin'/,
      `${f}: does not use the local esbuild — npx costs start-up time per call`,
    );
  }
});

test('build-ts.js starts esbuild exactly once, not per file', () => {
  const src = read('scripts/build-ts.js');
  // One call with --outdir/--outbase instead of a loop with --outfile.
  assert.match(src, /--outbase=/, 'Without --outbase the directory structure gets lost');
  assert.doesNotMatch(
    src,
    /for \(const tsFile of files\) \{[\s\S]{0,400}execFileSync/,
    'esbuild must not be started per file',
  );
});

test('the npx fallback version matches package.json', () => {
  const pkg = JSON.parse(read('package.json'));
  const want = (pkg.devDependencies.esbuild || '').replace(/^[^0-9]*/, '');
  assert.ok(want, 'esbuild is missing in the devDependencies');
  for (const f of ['scripts/build-ts.js', 'scripts/build-frontend.js']) {
    const m = read(f).match(/const ESBUILD_VERSION = '([^']+)'/);
    assert.ok(m, `${f}: ESBUILD_VERSION not found`);
    assert.equal(
      m[1],
      want,
      `${f}: ${m[1]} differs from package.json (${want}) — otherwise the same command would build differently depending on the environment`,
    );
  }
});

test('tests do not rebuild dist/ if it is current', () => {
  const src = read('test/helpers/sources.js');
  assert.match(
    src,
    /function distIsFresh/,
    'Without this check EVERY test file rebuilds the complete tree — each runs in its own process',
  );
});

test('the runtime stage runs no npm scripts', () => {
  // After the `FROM` of the runtime stage no npm command may stand that triggers
  // scripts: scripts/ is not copied there, the Docker build would abort —
  // visible only in the real build, not in type check or test suite.
  const df = read('Dockerfile');
  const stages = df.split(/^FROM /m);
  assert.ok(stages.length >= 3, 'The Dockerfile no longer has two stages');
  const runtime = stages[stages.length - 1];
  assert.doesNotMatch(
    runtime,
    /RUN\s+npm\s+(ci|install|prune)(?![^\n]*--ignore-scripts)/,
    'No npm command without --ignore-scripts may run in the runtime stage — scripts/ does not exist there',
  );
});

test('devDependencies do not end up in the runtime image', () => {
  // Build tools do not belong in the image: needless size and attack surface.
  const df = read('Dockerfile');
  assert.match(df, /npm prune --omit=dev/, 'Without prune the copied node_modules also contains the devDependencies');
  // prune must come AFTER the frontend build, otherwise esbuild is missing there.
  assert.ok(
    df.indexOf('npm prune --omit=dev') > df.indexOf('build-frontend.js'),
    'prune runs too early — esbuild is still needed for the frontend build',
  );
});

test('compose.yaml no longer mounts anything into public/', () => {
  // Images live under data/images/, and public/ is immutable
  // build content: a write mount into it undermines that.
  const compose = read('compose.yaml');
  const mounts = [...compose.matchAll(/^\s*-\s*([^\s:#]+):([^\s:#]+)/gm)].map(m => m[2]);
  const intoPublic = mounts.filter(t => t.startsWith('/app/public'));
  assert.deepEqual(intoPublic, [], `Mount into public/: ${intoPublic.join(', ')} — images belong under /app/data`);
});

test("the data directory is the app's only data volume, the key lies next to it", () => {
  const compose = read('compose.yaml');
  // app and jobs mount the same ./data; besides that only the data key,
  // which precisely should not live in data/ (UPGRADE.md#datenschluessel-ort).
  const appMounts = [...new Set([...compose.matchAll(/^\s*-\s*\.\/[^\s:#]+:(\/app[^\s:#]*)/gm)].map(m => m[1]))].sort();
  assert.deepEqual(
    appMounts,
    ['/app/data', '/app/schluessel'],
    'Everything persistent lives under data/ — a second volume only creates an orphaned folder',
  );
});

test('no build artifacts next to the TypeScript sources', () => {
  // Products only to dist/ and public/js/app.bundle.js: a .js next to its
  // .ts wins with require() without extension, and `npm run dev` would run stale code.
  const walk = dir => {
    const out = [];
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(rel));
      else out.push(rel);
    }
    return out;
  };
  const offenders = [];
  for (const dir of ['db', 'jobs', 'routes', 'src']) {
    offenders.push(...walk(dir).filter(f => f.endsWith('.js')));
  }
  if (fs.existsSync(path.join(ROOT, 'server.js'))) offenders.push('server.js');
  assert.deepEqual(
    offenders,
    [],
    `In-place artifacts in the source tree: ${offenders.join(', ')} — ` +
      'delete them and build with `node scripts/build-ts.js --outdir dist`',
  );
});

// ── Type packages describe the same major version that also runs ─────────────
/**
 * Otherwise tsc checks against an API that is not shipped like that, and a
 * message is missing. Only the MAJOR VERSION: type packages catch up in minor and
 * patch versions on their own.
 */
test('@types/* describe the same major version as the package itself', () => {
  const pkg = JSON.parse(read('package.json'));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const main = s => {
    const m = String(s).match(/(\d+)\./);
    return m ? m[1] : null;
  };

  // Exemptions: DefinitelyTyped counts the major version by the declarations,
  // not by the library. An entry is a DECISION with a rationale,
  // not a silencing.
  const carteBlanche = {
    archiver: 'Typpaket zählt eigenständig; 8.x ist die aktuelle Fassung für archiver 7',
    'connect-pg-simple': 'Typpaket steht seit Jahren auf 7.x, die Bibliothek bei 10 — DT zählt hier nicht mit',
    nodemailer: '8.0.1 ist die NEUESTE veröffentlichte Fassung; für nodemailer 9 gibt es noch keine',
  };

  const deviating = [];
  let checked = 0;
  for (const [name, span] of Object.entries(all)) {
    if (!name.startsWith('@types/')) continue;
    const target = name.slice('@types/'.length).replace('__', '/');
    if (!(target in all)) continue; // @types/node and the like have no counterpart
    checked++;
    if (target in carteBlanche) continue;
    const a = main(all[target]),
      b = main(span);
    if (a && b && a !== b) deviating.push(`${target} ${all[target]} ↔ ${name} ${span}`);
  }

  // An exemption for a package that no longer exists hides the real question
  // next time.
  const orphaned = Object.keys(carteBlanche).filter(z => !(z in all));
  assert.deepEqual(orphaned, [], `Exemption without a package — remove the entry: ${orphaned.join(', ')}`);

  assert.ok(checked >= 5, `Only ${checked} pairs found — are the type packages still called @types/<package>?`);
  assert.deepEqual(deviating, [], 'Type package and package in different major versions:\n  ' + deviating.join('\n  '));
});

// strictNullChecks stays on, and tsc must run through cleanly (CI step).
test('tsconfig has strictNullChecks on, and the CI checks the types as a step of its own', () => {
  // The tsc run itself is done by CI (step “type check”); run here twice
  // it cost every test run about 15 s (review report arch17-web-b, N7).
  // Counter-check (05.11.2026): the step `npx tsc --noEmit` removed from web-ci.yml → red.
  const raw = read('tsconfig.json').replace(/^\s*\/\/[^\n]*$/gm, '');
  const cfg = JSON.parse(raw);
  assert.equal(cfg.compilerOptions.strictNullChecks, true, 'strictNullChecks was switched off again in the tsconfig');
  const ci = fs.readFileSync(path.join(ROOT, '..', '.github', 'workflows', 'web-ci.yml'), 'utf8');
  assert.match(ci, /^\s+run: npx tsc --noEmit\s*$/m, 'the CI no longer checks the server types');
});

/**
 * The address of the test database is NEVER read without a fallback value: a
 * child process without it got `undefined`, and the file's run then aborted
 * with a message that says nothing about the cause. Comments out
 * BEFORE searching — otherwise the rule would report its own explanatory text.
 */
test('the address of the test database has a fallback value everywhere', () => {
  const { withoutComments } = require('./helpers/sources');
  const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js'));
  let parsed = 0;
  const withoutFallback = [];
  for (const f of files) {
    const src = withoutComments(fs.readFileSync(path.join(__dirname, f), 'utf8'));
    for (const m of src.matchAll(/process\.env\.TEST_DATABASE_URL\s*(\|\|)?/g)) {
      parsed++;
      if (!m[1]) withoutFallback.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  // Self-proof: if the pattern finds nothing, the list would be empty and the test
  // green without having checked anything.
  assert.ok(parsed >= 50, `Only ${parsed} accesses to TEST_DATABASE_URL found — pattern outdated?`);
  assert.deepEqual(
    withoutFallback,
    [],
    'These places read TEST_DATABASE_URL without a fallback value:\n  ' +
      withoutFallback.join('\n  ') +
      '\nIf the variable is not set, undefined arrives there. In a ' +
      'child process the whole test run then aborts with a message that ' +
      'says nothing about the cause.',
  );
});

/**
 * The pg client in CI has the service's major version, and the number appears
 * ONCE: pg_dump refuses a version older than the server, and two
 * numbers for the same thing drift apart.
 */

const SCRIPTS = path.join(ROOT, '..', '.github', 'scripts');

/** Runs a CI script with stand-ins on PATH; `bin` maps a command name to its bash body. */
function runScript(t, script, bin, args = [], cwd = ROOT) {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-script-'));
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(bin))
    fs.writeFileSync(path.join(location, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  const summary = path.join(location, 'summary');
  const r = spawnSync('bash', [path.join(SCRIPTS, script), ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${location}:${process.env.PATH}`,
      RUNNER_TEMP: location,
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  return { ...r, location };
}

// Counter-checks (30.11.2026): in pg-client.sh `postgresql-client-${major}` → `postgresql-client-17` → red
// “… follows the version of the service”; the final `pg_dump --version | grep` deleted → red, the same test.
test('the pg client in CI follows the version of the service', () => {
  const yml = fs.readFileSync(path.join(ROOT, '..', '.github', 'workflows', 'web-ci.yml'), 'utf8');
  const script = fs.readFileSync(path.join(SCRIPTS, 'pg-client.sh'), 'utf8');
  assert.ok(/image:\s*postgres:(\d+)/.test(yml), 'No Postgres service definition found in the workflow');
  const setup = ['checks', 'test-shard'].flatMap(id => W.job('web-ci.yml', id).steps.flatMap(x => W.scriptsOf(x)));
  assert.ok(setup.includes('pg-client.sh'), 'the workflow does not call pg-client.sh');
  assert.deepEqual(
    [...`${yml}\n${script}`.matchAll(/postgresql-client-(\d+)/g)].map(m => m[1]),
    [],
    'a fixed client version',
  );
  assert.match(script, /postgresql-client-\$\{major\}/, 'the client version does not come from the service');
  assert.match(script, /pg_dump --version \| grep/, 'nobody checks whether pg_dump really is the right version');
});

// Counter-checks (30.11.2026): in web-red-tests.sh RED_PATTERN without `✖` → red (the spec reporter of Node 26
// reports nothing); the `else` branch without annotation → red “… red without a red test”; the same two in
// android-red-tests.sh → red.
// The Android log comes from gradle-retry.sh, which pipes Gradle through tee with pipefail.
test('both workflows report what was red', t => {
  const web = W.job('web-ci.yml', 'test-shard');
  assert.match(
    W.step(web, 'Tests').run,
    /set -o pipefail[\s\S]*tee "\$RUNNER_TEMP\/test\.log"/,
    'web-ci.yml: no capture',
  );
  const android = W.job('android.yml', 'build');
  assert.match(
    W.step(android, 'Unit-Tests').run,
    /gradle-retry\.sh "\$RUNNER_TEMP\/test\.log"/,
    'android.yml: no capture',
  );
  assert.match(W.scriptText('android/gradle-retry.sh'), /set -o pipefail[\s\S]*\| tee "\$LOG"/);
  assert.match(W.scriptText('android/after-failure.sh'), /android-red-tests\.sh" "\$1"/);
  for (const [job, name, called] of [
    [web, 'Rote Tests auflisten', 'web-red-tests.sh'],
    [android, 'Fehlschlag beschreiben', 'android/after-failure.sh'],
  ]) {
    const s = W.step(job, name);
    assert.equal(s.if, 'failure()', `${called} not on failure`);
    assert.deepEqual(W.scriptsOf(s), [called]);
    assert.match(s.run, /"\$RUNNER_TEMP\/test\.log"/);
  }
  for (const [script, red] of [
    ['web-red-tests.sh', '✖ a test that broke\n'],
    ['android-red-tests.sh', 'ch.X > a test FAILED\n'],
  ]) {
    const report = (/** @type {string} */ log) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'red-log-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      fs.writeFileSync(path.join(dir, 'test.log'), log);
      return runScript(t, script, {}, [path.join(dir, 'test.log')]);
    };
    const r = report(`${red}# tests 2\n# pass 1\n# fail 1\n`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /::error title=(Roter Test|Android rot)::/, `${script}: the red test is not annotated`);
    assert.match(r.stdout, /::notice title=Testsumme::/, `${script}: no summary line`);
    const silent = report('Error: Cannot find module x\n');
    assert.match(
      silent.stdout,
      /::error title=\w+[^:]*ohne einzelnen Fehlschlag::/,
      `${script}: red without a red test`,
    );
  }
});

// Counter-checks (30.11.2026): in npm-audit.sh `moderate` removed from SEVERE → red “a finding from moderate”;
// the retry branch without exit → red “an unreadable answer”; `--fetch-timeout` removed → red.
test('npm audit: a finding from "moderate" makes the run red, an unreadable answer too', t => {
  const audit = (/** @type {object | string} */ answer, /** @type {object} */ full = {}) =>
    runScript(t, 'npm-audit.sh', {
      npm: `echo "$*" >> "$RUNNER_TEMP/calls"
case "$*" in *--omit=dev*) printf '%s' '${typeof answer === 'string' ? answer : JSON.stringify(answer)}' ;; *) printf '%s' '${JSON.stringify(full)}' ;; esac`,
    });
  const report = (/** @type {string | null} */ level, name = 'probe') => {
    const m = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
    const vulnerabilities = {};
    if (level) {
      m[level] = 1;
      vulnerabilities[name] = { severity: level, via: ['GHSA-probe'] };
    }
    return { metadata: { vulnerabilities: m }, vulnerabilities };
  };
  const clean = audit(report(null));
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /::notice title=npm audit::/);
  assert.match(fs.readFileSync(path.join(clean.location, 'calls'), 'utf8'), /--fetch-timeout=/, 'no own deadline');
  assert.equal(audit(report('low')).status, 0, '„low“ makes the run red');
  const mean = audit(report('moderate'));
  assert.notEqual(mean.status, 0, 'a finding „moderate“ makes the run red');
  assert.match(mean.stdout, /::error title=Schwachstelle::probe \(moderate\)/);
  const vendor = audit(report(null), report('high', 'pdfjs-dist'));
  assert.notEqual(vendor.status, 0, 'a finding in public/vendor makes the run red');
  const broken = audit('<html>busy</html>');
  assert.notEqual(broken.status, 0, 'an unreadable answer is red');
  assert.match(broken.stdout, /::error title=npm audit ohne auswertbare Antwort::/);
});

test('the CI workflow checks what it is supposed to check', () => {
  const p = path.join(ROOT, '..', '.github', 'workflows', 'web-ci.yml');
  assert.ok(fs.existsSync(p), 'There is no CI workflow anymore');
  // The installation lives in the composite action the workflow calls.
  const setup = path.join(ROOT, '..', '.github', 'actions', 'web-setup', 'action.yml');
  const yml = `${fs.readFileSync(p, 'utf8')}\n${fs.readFileSync(setup, 'utf8')}`;
  assert.match(yml, /uses: \.\/\.github\/actions\/web-setup/, 'the CI does not install via web-setup');

  // 1. REQUIRE_DB. WITHOUT this variable the database suites skip themselves
  //    when they get no connection — in CI that would be the
  //    worst: a green run that never executed half of it.
  assert.match(yml, /REQUIRE_DB:\s*'1'/, 'Without REQUIRE_DB=1 CI silently skips all DB suites');

  // 2. A real database, in the major version from production.
  const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
  const operation = (compose.match(/image:\s*postgres:(\d+)/) || [])[1];
  const ci = (yml.match(/image:\s*postgres:(\d+)/) || [])[1];
  assert.ok(operation && ci, 'Postgres image not found');
  assert.equal(
    ci,
    operation,
    `CI checks against PostgreSQL ${ci}, production runs ${operation} — ` +
      'locks, indexes and planner behavior differ between major versions',
  );

  // 3. The four steps that together carry the statement. `npm ci` instead of
  //    `npm install` belongs to it: only the former fails when package.json
  //    and lockfile drift apart.
  const code = yml
    .split('\n')
    .filter(z => !z.trimStart().startsWith('#'))
    .join('\n');
  for (const [pattern, why] of /** @type {[RegExp, string][]} */ ([
    [/\bnpm ci\b/, 'npm install würde ein abweichendes Lockfile stillschweigend hinnehmen'],
    [/\bnpx tsc --noEmit/, 'ohne Typprüfung sagt der Lauf nichts über strictNullChecks'],
    [/\bnpm run build\b/, 'ohne frischen Build prüft CI womöglich ein altes dist/'],
    [/\bnpm test\b/, 'ohne Tests ist der ganze Lauf sinnlos'],
    [/\bnpm run typecheck:strict/, 'die gestaffelte noImplicitAny-Prüfung fehlt'],
    [/\bnpm run typecheck:frontend/, 'die Typprüfung der Oberfläche fehlt'],
  ])) {
    assert.match(code, pattern, `CI-Workflow: ${why}`);
  }
  // Counter-check of the comment rule: `npm install` stands ONLY in the prose of the
  // rationale. If it remained after cutting, the function would cut
  // nothing — and everything above would be worthless.
  assert.doesNotMatch(
    code,
    /\bnpm install\b/,
    'npm install is in the executable part of the workflow — or the ' + 'comment lines are no longer cut away.',
  );
});

// Counter-check (01.12.2026): `set -o pipefail` removed from „Release bauen“ → red, the message names it.
test('a pipe in the workflow does not lose the failure', () => {
  const PASS_THROUGH = /\|\s*(tee|head|tail|cat)\b/;
  const PIPEFAIL = /set -o pipefail|set -[a-z]*o[a-z]* pipefail/;
  let checked = 0;
  for (const file of W.workflowFiles())
    for (const [id, job] of Object.entries(W.workflow(file).jobs))
      for (const s of job.steps ?? []) {
        if (!PASS_THROUGH.test(String(s.run ?? ''))) continue;
        checked++;
        // GitHub runs an explicit `shell: bash` as `bash -eo pipefail`.
        if (s.shell === 'bash' || /-o pipefail/.test(s.shell ?? '')) continue;
        assert.match(s.run, PIPEFAIL, `${file}:${id}: “${s.name}” pipes into a pass-through without pipefail`);
      }
  for (const f of ['android/gradle-retry.sh'])
    if (PASS_THROUGH.test(W.scriptText(f))) assert.match(W.scriptText(f), PIPEFAIL, f);
  assert.ok(checked >= 2, 'No run block with a pass-through found');
});

test('the noImplicitAny exception list is still correct', () => {
  // The script checks itself in both directions (new debt / orphaned
  // entries) and is only executed here so that a violation also
  // shows when someone only runs `npm test`.
  const { execFileSync } = require('node:child_process');
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-noimplicitany.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    assert.fail(String(e.stdout || '') + String(e.stderr || ''));
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// The Node version stands in three places and must be the same everywhere
// ═══════════════════════════════════════════════════════════════════════════
/**
 * The occasion: the Dockerfile ran on `node:20-alpine`, and the
 * CI workflow wrote `node-version: '20'` with the rationale “as in the
 * Dockerfile". The rationale was right, the number wrong — Node 20 had reached
 * its end of life on 30.04.2026 and since then got no …
 */
test('Dockerfile and CI run on the same, supported Node version', () => {
  const docker = read('Dockerfile');
  // The workflow lives in the root directory of the REPOSITORY, not in
  // Web-App/ — see the paragraph in the test above.
  // CI installs Node via the composite action web-setup (web-ci.yml calls it).
  const ci = read('../.github/actions/web-setup/action.yml');
  assert.match(read('../.github/workflows/web-ci.yml'), /uses: \.\/\.github\/actions\/web-setup/);

  const inImage = [...docker.matchAll(/^FROM node:(\d+)-/gm)].map(m => m[1]);
  assert.ok(
    inImage.length >= 2,
    `Only ${inImage.length} FROM node:… in the Dockerfile — do the two stages still exist?`,
  );
  assert.equal(
    new Set(inImage).size,
    1,
    `Build and runtime stage run on different Node versions: ${inImage.join(', ')}`,
  );

  const inCi = (ci.match(/node-version:\s*'(\d+)'/) || [])[1];
  assert.ok(inCi, 'The CI workflow does not pin a Node version');
  assert.equal(
    inCi,
    inImage[0],
    `CI checks on Node ${inCi}, Node ${inImage[0]} is shipped — ` + 'then a green run says nothing about the image',
  );
  // .nvmrc for local development (`nvm use`). Counter-check (04.11.2026):
  // .nvmrc to 24 → red “.nvmrc names Node 24”.
  const nvmrc = read('.nvmrc').trim();
  assert.equal(nvmrc, inImage[0], `.nvmrc names Node ${nvmrc}, Node ${inImage[0]} is shipped`);

  // Expired lines. When adding, please write the date with it.
  const expired = {
    14: '30.04.2023',
    16: '11.09.2023',
    18: '30.04.2025',
    20: '30.04.2026',
    // Odd lines never reach LTS and expire after six months.
    19: 'nie LTS',
    21: 'nie LTS',
    23: 'nie LTS',
    25: 'nie LTS',
  };
  assert.ok(
    !(inImage[0] in expired),
    `Node ${inImage[0]} has received no security patches since ${expired[inImage[0]]} — ` +
      'that is not an old version but an unpatched runtime',
  );
});

/**
 * @types/node describes the same Node major version that also runs: otherwise the
 * compiler would check against a different standard library than the executed one.
 * The general rule “type package and package in the same major version" further
 * up does not apply here: `node` is not a dependency in package.json, the
 * version is in the Dockerfile.
 */
test('@types/node matches the Node version from the Dockerfile', () => {
  const inImage = (read('Dockerfile').match(/^FROM node:(\d+)-/m) || [])[1];
  const types = (JSON.parse(read('package.json')).devDependencies['@types/node'] || '').match(/(\d+)\./);
  assert.ok(inImage, 'No Node version found in the Dockerfile');
  assert.ok(types, '@types/node is missing in the devDependencies');
  assert.equal(
    types[1],
    inImage,
    `Node ${inImage} is shipped, type checking runs against @types/node ${types[1]} — ` +
      'then the compiler describes a different standard library than the running one',
  );
});

/**
 * A migration that no longer exists in the source is also no longer
 * in dist/ after the build.
 */
test('orphaned .sql files disappear on the next build', async t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-bau-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));

  // The path is written literally here and not in a variable: eigenbruecken.test.js
  // counts paths with a variable segment and does not let the number grow. The
  // ratchet is justified — a composed path is exactly the one where
  // nobody notices that the file no longer exists.
  const build = () =>
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-ts.js'), '--outdir', target], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  const sql = dir =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter(f => f.endsWith('.sql'))
          .sort()
      : [];
  const source = path.join(ROOT, 'db/migrations');
  const built = path.join(target, 'db/migrations');

  build();
  const expected = sql(source);
  assert.ok(
    expected.length >= 20,
    `Only ${expected.length} migrations found in the source — too few; is the path still right? ` +
      `Without them this case checks nothing.`,
  );
  assert.deepEqual(sql(built), expected, 'The build does not carry exactly the migrations of the source.');

  // Set up the case: a migration that exists only in the target.
  const foreign = path.join(built, '9999-verwaist-aus-anderem-zweig.sql');
  fs.writeFileSync(foreign, '-- aus einem anderen Zweig zurueckgeblieben\nSELECT 1;\n');
  const jsBefore = countJs(target);

  build();
  assert.ok(
    !fs.existsSync(foreign),
    'The orphaned migration is still in dist/ after the build. db/migrate.ts reads ' +
      'this directory and runs it as if it were part of the schema.',
  );
  assert.deepEqual(sql(built), expected, 'More than the orphaned file disappeared during the cleanup.');
  assert.equal(
    countJs(target),
    jsBefore,
    'The cleanup touched .js files. It may only remove sourceless ' + 'non-TS copies.',
  );

  // Two independent proofs that removeOrphaned() took the file: the build names it,
  // and a file with a foreign extension stays (otherwise something cleaned up wholesale).
  const strayFile = path.join(built, 'nicht-mitkopiert.md');
  fs.writeFileSync(foreign, '-- zweiter Versuch\nSELECT 1;\n');
  fs.writeFileSync(strayFile, 'keine mitkopierte Endung — darf liegen bleiben\n');

  const log = build();
  assert.match(
    log,
    /orphaned file\(s\) removed:.*9999-verwaist-aus-anderem-zweig\.sql/,
    `The build does not name the removed file in the log. Then it is unclear whether it fell victim to removeOrphaned() or is missing for another reason — and whoever later looks for why a file is gone finds no trace.\n${log}`,
  );
  assert.ok(!fs.existsSync(foreign), 'The orphaned .sql is still there.');
  assert.ok(
    fs.existsSync(strayFile),
    'The .md has disappeared too. Then something cleans up WHOLESALE, and the case ' +
      'above does not check the targeted removal of sourceless copies.',
  );
});

/** @param {string} root @returns {number} number of .js files below */
function countJs(root) {
  let n = 0;
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, e.name);
    if (e.isDirectory()) n += countJs(abs);
    else if (e.name.endsWith('.js')) n++;
  }
  return n;
}

// Counter-checks (01.12.2026): matrix with three shards → red “one job per shard”; `checks` removed from
// the needs of `test` → red “test waits for checks and shards”; the merge before `check` removed → red.
test('the web suite runs in shards, and the required check “test” aggregates them', () => {
  const shards = W.job('web-ci.yml', 'test-shard');
  const count = shards.strategy.matrix.shard.length;
  assert.ok(count >= 2, 'not sharded');
  assert.deepEqual(
    shards.strategy.matrix.shard,
    Array.from({ length: count }, (_, i) => i + 1),
    'one job per shard',
  );
  assert.equal(shards.strategy['fail-fast'], false, 'a red shard must not cancel the others: the log names all reds');
  const run = W.step(shards, 'Tests').run;
  assert.ok(run.includes(`--shard "$SHARD/${count}"`), 'one job per shard: --shard names the same count');
  assert.match(run, /--coverage[\s\S]*--summary shard-result\/summary\.json/);
  const upload = W.step(shards, 'Ergebnis hochladen');
  assert.equal(upload.if, 'always()', 'a red shard still delivers its summary');

  const all = W.job('web-ci.yml', 'test');
  assert.deepEqual([...all.needs].sort(), ['changes', 'checks', 'test-shard'], 'test waits for checks and shards');
  assert.match(all.if, /^always\(\) && needs\.changes\.outputs\.web == 'true'$/, 'test runs even when a shard is red');
  const gate = W.step(all, 'Prüfungen und alle Teile grün?');
  assert.match(gate.run, /"\$CHECKS" = success/);
  assert.match(gate.run, /"\$SHARDS" = success/);
  assert.equal(W.step(all, 'Abschlusszeile aller Teile').run, 'node scripts/test-run.js --aggregate shards');
  assert.match(W.step(all, 'Abdeckung').run, /coverage\.js merge shards && node scripts\/coverage\.js check/);
});
