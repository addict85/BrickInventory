/**
 * The workflows' structure, read as parsed YAML: where they live, how actions are pinned, which
 * job may do what (permissions, environments, credentials, caches) and in which order the
 * publishing steps run. What the step scripts do is checked by running them (ci-scripts.test.js).
 *
 * Counter-checks (measured 01.12.2026, each alone, then reverted):
 *   A  `head_repository` line removed from the `if:` of docker-publish.yml's check job → red
 *      “a foreign repository (fork) must not trigger an image”
 *   B  actions/checkout in web-ci.yml as `@v7` → red “not pinned by commit SHA”
 *   C  `security-events: write` added to the trivy job → red “only the CodeQL job …”
 *   D  `persist-credentials: false` removed from web-ci.yml's checkout → red, the list names
 *      “web-ci.yml:test”
 *   E  `permissions:` of android.yml's handover job removed → red “… without their own permissions”
 *   F  `no-cache: true` removed from docker-publish.yml's build → red “the signed build reads no cache”
 *   G  the Trivy step moved after “Image signieren” → red “Trivy checks the digest before it is signed”
 *   H  `cache-read-only: true` removed from android-setup → red “android-setup writes the cache”
 *   I  `--min-severity low` → `high` in security.yml → red “zizmor fails only from low on”
 *   J  `expired_at` removed from one entry of .github/trivy-operation.yaml → red “… without an expiry date”
 *   K  `sparse-checkout` removed from android-signing.yml's sign job → red “… checks out only the
 *      signing scripts”
 *   L  ZAP_IMAGE of the API scan without its digest → red “the signed-in API scan uses the pinned
 *      ZAP image …”; `::add-mask::$token` removed from zap-api-scan.sh → red the same
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('./helpers/workflows');

/** All `.github/workflows` folders in the tree, without node_modules, .git and tool worktrees. */
function workflowFolders(start) {
  const found = [];
  const skipped = new Set(['node_modules', '.git', 'dist', 'build', '.gradle', '.claude']);
  (function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || skipped.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.name === 'workflows' && path.basename(dir) === '.github') found.push(full);
      else walk(full);
    }
  })(start);
  return found;
}

// ci.yml once sat in Web-App/.github/workflows for months and never ran.
test('every workflow is where GitHub reads it, and the web CI is among them', () => {
  const folders = workflowFolders(W.ROOT);
  assert.ok(folders.includes(W.WORKFLOWS), `the walk did not find ${W.WORKFLOWS}: ${folders}`);
  assert.deepEqual(
    folders.filter(o => o !== W.WORKFLOWS),
    [],
    'workflow folders GitHub never reads',
  );
  assert.ok(W.workflowFiles().includes('web-ci.yml'), 'the only run of the web suite is missing');
});

const allUses = () => [...W.workflowFiles(), ...W.actionFiles()].flatMap(f => W.usesOf(f));
const local = uses => /^\.\/\.github\/(workflows|actions)\//.test(uses);

// A tag can be moved; only a SHA is fixed. A local workflow or action runs in the caller's commit.
test('every action is pinned by commit SHA, in the same version everywhere', () => {
  const uses = allUses();
  assert.ok(
    uses.some(([f]) => f.includes('android-setup')),
    'composite actions not read',
  );
  const loose = uses.filter(([, , u]) => !local(u) && !/@[0-9a-f]{40}$/.test(u)).map(x => x.join(': '));
  assert.deepEqual(loose, [], 'not pinned by commit SHA');
  const versions = new Map();
  for (const [f, , u] of uses.filter(([, , u]) => !local(u))) {
    const [action, sha] = u.split('@');
    versions.set(action, new Map([...(versions.get(action) ?? []), [sha, f]]));
  }
  assert.ok(versions.size >= 8, `only ${versions.size} actions found`);
  const disagreeing = [...versions].filter(([, v]) => v.size > 1).map(([a, v]) => `${a}: ${[...v.keys()]}`);
  assert.deepEqual(disagreeing, [], 'the same action in two versions');
});

// A red run only on main came after merging: three red Android runs stayed unnoticed on a branch.
test('a run that executes tests runs on every branch', () => {
  const testing = W.workflowFiles().filter(f =>
    Object.values(W.workflow(f).jobs).some(j =>
      (j.steps ?? []).some(s => /npm\s+test|testDebugUnitTest/.test(String(s.run ?? ''))),
    ),
  );
  assert.deepEqual(testing.sort(), ['android.yml', 'web-ci.yml']);
  for (const f of testing) assert.deepEqual(W.triggers(W.workflow(f)).push.branches, ['**'], f);
});

test('the Docker image only results from a push to main of this repository, without cache', () => {
  const check = W.job('docker-publish.yml', 'check');
  for (const condition of [
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
  ])
    assert.ok(check.if.includes(condition), `a foreign repository (fork) must not trigger an image: ${condition}`);
  const build = W.step(W.job('docker-publish.yml', 'build'), 'build').with;
  assert.equal(build['no-cache'], true, 'the signed build reads no cache');
  assert.ok(!build['cache-from'] && !build['cache-to'], 'the signed build reads no cache');
  assert.equal(build.provenance, 'mode=max', 'no provenance during the build');
  assert.match(build.sbom, /^generator=docker\/buildkit-syft-scanner:[\d.]+@sha256:[0-9a-f]{64}$/);
  const images = W.job('docker-publish.yml', 'build').strategy.matrix.image.map(i => i.file);
  assert.deepEqual(images, ['Dockerfile', 'Dockerfile.caddy'], 'Caddy is built like the app image');
});

// Trivy before cosign, attestations on the signed digest, tags last; credentials only in docker-hub.
test('the image is checked, signed and attested on its digest before it gets a tag', () => {
  const merge = W.job('docker-publish.yml', 'merge');
  assert.deepEqual(merge.permissions, { contents: 'read', 'id-token': 'write', attestations: 'write' });
  const at = name => W.stepIndex(merge, name);
  const trivy = W.step(merge, 'Lücken im veröffentlichten Digest');
  assert.equal(trivy.with['image-ref'], '${{ matrix.image.ref }}@${{ steps.manifest.outputs.digest }}');
  assert.equal(trivy.with['exit-code'], '1');
  assert.equal(trivy.with.severity, 'HIGH,CRITICAL');
  assert.ok(at('manifest') < at('Lücken im veröffentlichten Digest'));
  assert.ok(at('Lücken im veröffentlichten Digest') < at('signature'), 'Trivy checks the digest before it is signed');
  for (const name of ['Herkunft bescheinigen', 'Stückliste bescheinigen']) {
    const s = W.step(merge, name);
    assert.match(s.uses, /^actions\/attest-(build-provenance|sbom)@[0-9a-f]{40}$/);
    assert.equal(s.with['subject-digest'], '${{ steps.signature.outputs.digest }}', `${name} on the signed digest`);
    assert.ok(at('signature') < at(name) && at(name) < at('tags'), `tags come after ${name}`);
  }
  assert.match(
    W.step(merge, 'Stückliste der App').run,
    /npm sbom --omit=dev --package-lock-only --sbom-format=cyclonedx/,
  );
  assert.deepEqual(W.scriptsOf(W.step(merge, 'signature')), ['docker/sign.sh']);
  assert.deepEqual(W.scriptsOf(W.step(merge, 'tags')), ['docker/set-tags.sh']);
  const wf = W.workflow('docker-publish.yml');
  for (const [id, j] of Object.entries(wf.jobs))
    if (JSON.stringify(j).includes('secrets.DOCKERHUB_'))
      assert.equal(j.environment, 'docker-hub', `${id} reads DOCKERHUB_* without the docker-hub environment`);
});

test('the release APK is built without a build cache', () => {
  const run = W.step(W.job('android.yml', 'build'), 'Release bauen').run;
  const calls = run.split('\n').filter(z => /gradlew/.test(z));
  assert.ok(calls.length > 0);
  for (const z of calls) assert.match(z, /--no-build-cache/, z);
});

test('the security run checks code, dependencies, image, the running server and the workflows', () => {
  const wf = W.workflow('security.yml');
  assert.deepEqual(wf.permissions, { contents: 'read' }, 'only contents: read at the top');
  const writers = Object.entries(wf.jobs).filter(([, j]) => j.permissions?.['security-events'] === 'write');
  assert.deepEqual(
    writers.map(([id]) => id),
    ['codeql'],
    'only the CodeQL job may upload findings',
  );
  assert.deepEqual(
    wf.jobs.codeql.strategy.matrix.include.map(m => m.language),
    ['javascript-typescript', 'java-kotlin'],
  );
  assert.deepEqual(
    wf.jobs.trivy.steps.filter(s => s.with?.['scan-type']).map(s => s.with['scan-type']),
    ['fs', 'image'],
  );
  const zap = wf.jobs.zap;
  const baseline = zap.steps.find(s => /^zaproxy\/action-baseline@/.test(s.uses ?? ''));
  assert.match(baseline.with.docker_name, /@sha256:[0-9a-f]{64}$/, 'the ZAP image is not pinned by digest');
  assert.ok(fs.existsSync(path.join(W.GITHUB, baseline.with.rules_file_name.replace(/^\.github\//, ''))));
  assert.equal(W.step(zap, 'Server starten').env.NODE_ENV, 'production');
  const api = W.step(zap, 'ZAP-API mit Anmeldung');
  assert.equal(api.env.ZAP_IMAGE, baseline.with.docker_name, 'the signed-in API scan uses the pinned ZAP image …');
  assert.ok(fs.existsSync(path.join(W.GITHUB, 'zap-api-rules.tsv')));
  assert.match(W.scriptText('zap-api-scan.sh'), /::add-mask::\$token/, '… and masks its token');
  // ZAP once waited for a 404 until its timeout: v1 is gone.
  const stale = [...W.workflowFiles().map(f => path.join(W.WORKFLOWS, f)), ...scripts()].filter(f =>
    fs.readFileSync(f, 'utf8').includes('/api/v1'),
  );
  assert.deepEqual(stale, [], 'workflows asking a removed /api/v1 address');

  const zizmor = wf.jobs.zizmor;
  assert.ok(zizmor, 'security.yml has no zizmor job');
  assert.deepEqual(zizmor.permissions, { contents: 'read' }, 'the zizmor job may only read');
  const install = W.step(zizmor, 'zizmor installieren').run;
  assert.match(install, /zizmor==[\d.]+ --hash=sha256:[0-9a-f]{64}/, 'zizmor is not installed by hash');
  assert.match(install, /--require-hashes/);
  const check = W.step(zizmor, 'Workflows prüfen').run;
  assert.match(check, /--min-severity low\b/, 'zizmor fails only from low on');
  assert.match(check, /--config \.github\/zizmor\.yml/);
  assert.match(check, /\.github\/workflows \.github\/actions/);
});

/** Every script under .github/scripts. */
function scripts(dir = W.SCRIPTS) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? scripts(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

// Secrets are named, never inherited; a zizmor exception carries its reason on the line.
test('no workflow hands on all secrets, and every zizmor exception has a reason', () => {
  const inherit = W.workflowFiles().flatMap(f =>
    Object.entries(W.workflow(f).jobs)
      .filter(([, j]) => j.secrets === 'inherit')
      .map(([id]) => `${f}:${id}`),
  );
  assert.deepEqual(inherit, [], 'secrets: inherit');
  const unexplained = [];
  for (const f of [...W.workflowFiles().map(n => path.join('workflows', n)), ...W.actionFiles()]) {
    const lines = fs.readFileSync(path.join(W.GITHUB, f), 'utf8').split('\n');
    lines.forEach((z, i) => {
      const m = z.match(/# zizmor: ignore\[[a-z-]+\](.*)$/);
      if (m && !m[1].trim() && !(lines[i - 1] ?? '').trim().startsWith('#')) unexplained.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(unexplained, [], 'zizmor exception without a reason');
});

// Renovate never ran next to Dependabot and opened every update twice.
test('Dependabot maintains npm, Gradle, images and actions from the root configuration', () => {
  const entries = W.workflow('dependabot.yml').updates;
  const find = (eco, dir) => entries.find(e => e['package-ecosystem'] === eco && e.directory === dir);
  for (const [eco, dir] of [
    ['npm', '/Web-App'],
    ['gradle', `/${'Android'}-App`],
    ['docker', '/Web-App'],
    ['docker-compose', '/Web-App'],
    ['github-actions', '/'],
  ]) {
    const e = find(eco, dir);
    assert.ok(e, `${eco} in ${dir}: nobody keeps it up to date`);
    assert.equal(e.schedule.interval, 'weekly');
    assert.ok(e['open-pull-requests-limit'] >= 1 && e['open-pull-requests-limit'] <= 5, `${eco}: open PRs limited`);
  }
  for (const eco of ['npm', 'gradle'])
    assert.ok(entries.find(e => e['package-ecosystem'] === eco).cooldown['default-days'] >= 1, `${eco}: cooldown`);
  assert.ok(
    find('docker-compose', '/Web-App').ignore.some(
      i => i['dependency-name'] === 'postgres' && i['update-types'].includes('version-update:semver-major'),
    ),
    'a PostgreSQL major version needs a data migration, not a silent update',
  );
  const renovate = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', '.claude', 'build', '.gradle', 'dist'].includes(e.name)) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (/^renovate\.json5?$|^\.renovaterc/.test(e.name)) renovate.push(e.name);
    }
  })(W.ROOT);
  assert.deepEqual(renovate, [], 'only one tool');
});

test('the images from compose.yaml go through Trivy, with exceptions only from the YAML list', () => {
  const sec = W.workflow('security.yml').jobs;
  assert.deepEqual(W.scriptsOf(W.step(sec['compose-images'], 'read')), ['compose-images.sh']);
  const trivy = sec['trivy-compose'];
  assert.equal(trivy.strategy.matrix.image, '${{ fromJSON(needs.compose-images.outputs.images) }}');
  const scan = W.step(trivy, 'Bekannte Lücken').with;
  assert.equal(scan['image-ref'], '${{ matrix.image }}');
  assert.equal(scan['exit-code'], '1', 'Trivy for the production images is not enforcing');
  assert.equal(scan.trivyignores, '.github/trivy-operation.yaml');
  assert.ok(!fs.existsSync(path.join(W.GITHUB, 'trivy-operation.ignore')), 'the old list without binding');
  const own = sec['trivy-own-build'];
  assert.match(W.step(own, 'Caddy bauen').run, /docker build -f Web-App\/Dockerfile\.caddy /);
  assert.equal(W.step(own, 'Bekannte Lücken').with['exit-code'], '1');
  assert.equal(W.step(own, 'Bekannte Lücken').with.trivyignores, undefined, 'Caddy is checked without exceptions');
});

test('Trivy exceptions of the operations images: bound to file or package, with deadline and reason', () => {
  const list = W.workflow('trivy-operation.yaml').vulnerabilities;
  assert.ok(list.length >= 40, `only ${list.length} exceptions read`);
  const ids = list.map(e => e.id);
  assert.deepEqual(
    ids.filter((x, i) => ids.indexOf(x) !== i),
    [],
    'duplicate exception',
  );
  for (const e of list) {
    assert.match(e.id, /^CVE-\d{4}-\d+$/);
    assert.match(String(e.expired_at ?? ''), /^\d{4}-\d{2}-\d{2}$/, `${e.id} without an expiry date`);
    assert.ok((e.statement ?? '').length > 20, `${e.id} without a reason`);
    const paths = e.paths ?? [],
      purls = e.purls ?? [];
    assert.ok(paths.length + purls.length > 0, `${e.id} is bound to no file and no package`);
    for (const p of purls) assert.match(p, /^pkg:apk\/alpine\/[a-z0-9.+-]+$/, `${e.id}: ${p}`);
    for (const p of paths) assert.doesNotMatch(p, /^\/|\*/, `${e.id}: ${p} is not a fixed path`);
  }
  assert.ok(
    list.some(e => (e.paths ?? []).includes('usr/local/bin/gosu')),
    'no exception for gosu',
  );
  const raw = fs.readFileSync(path.join(W.GITHUB, 'trivy-operation.yaml'), 'utf8');
  assert.doesNotMatch(raw, /^\s*# (caddy|pgweb)/m, 'Caddy or pgweb with accepted vulnerabilities');
});

test('the Android vulnerability check blocks, with a counter-check that must be red', () => {
  const job = W.job('security.yml', 'android-dependencies');
  assert.equal(job['continue-on-error'], undefined, 'the whole job must not be allowed to go red');
  const scan = W.step(job, 'Bekannte Lücken').with;
  assert.equal(scan['exit-code'], '1');
  assert.equal(scan.severity, 'HIGH,CRITICAL');
  assert.equal(scan['ignore-unfixed'], true);
  assert.match(W.step(job, 'Lockfiles schreiben').run, /log4j-core:2\.14\.1/);
  assert.equal(W.step(job, 'counter_check')['continue-on-error'], true);
  assert.match(W.step(job, 'Gegenprobe war rot').env.RESULT, /steps\.counter_check\.outcome/);
  const lines = fs.readFileSync(path.join(W.ROOT, scan.trivyignores), 'utf8').split('\n');
  lines.forEach((z, i) => {
    if (!z.trim() || z.startsWith('#')) return;
    assert.match(z, /^CVE-\d{4}-\d+ exp:\d{4}-\d{2}-\d{2}$/, `exception without an expiry date: ${z}`);
    assert.match(lines[i - 1] ?? '', /^# \S.{10,}/, `exception without a reason above it: ${z}`);
  });
  // The release asks for exactly this job by name.
  assert.ok(job.name.startsWith('Trivy (Android-Abhängigkeiten'));
  assert.match(W.scriptText('release/security-green.sh'), /startswith\("Trivy \(Android-Abhängigkeiten"\)/);
});

/** [file, job id, job] of every job that checks out the repository. */
const checkouts = () =>
  W.workflowFiles().flatMap(f =>
    Object.entries(W.workflow(f).jobs).flatMap(([id, j]) =>
      (j.steps ?? []).filter(s => /^actions\/checkout@/.test(s.uses ?? '')).map(s => [f, id, s]),
    ),
  );

// Each writer pushes a branch: proposals and reference images.
test('checkouts keep no credentials, except where the job writes', () => {
  const keeping = checkouts()
    .filter(([, , s]) => s.with?.['persist-credentials'] !== false)
    .map(([f, id]) => `${f}:${id}`);
  assert.deepEqual(keeping.sort(), [
    'android-baseline-profile.yml:propose',
    'android.yml:checksums-propose',
    'android.yml:screenshots-commit',
  ]);
});

const writes = j => Object.values(j.permissions ?? {}).includes('write') || j.permissions === 'write-all';

test('the token starts read-only or empty at the top, and android.yml names every job’s rights', () => {
  const loose = W.workflowFiles().filter(f => {
    const p = W.workflow(f).permissions;
    return !(p && (Object.keys(p).length === 0 || JSON.stringify(p) === '{"contents":"read"}'));
  });
  assert.deepEqual(loose, [], 'top-level rights wider than contents: read');
  for (const [file, expected] of /** @type {[string, string[]][]} */ ([
    ['android.yml', ['checksums-propose', 'screenshots-commit']],
    ['android-baseline-profile.yml', ['propose']],
  ])) {
    const wf = W.workflow(file);
    assert.deepEqual(wf.permissions, {}, `${file}: not {}`);
    const jobs = Object.entries(wf.jobs);
    assert.deepEqual(
      jobs.filter(([, j]) => !j.permissions).map(([id]) => id),
      [],
      `jobs of ${file} without their own permissions`,
    );
    assert.deepEqual(
      jobs.filter(([, j]) => writes(j)).map(([id]) => id),
      expected,
      `jobs of ${file} with writing rights`,
    );
  }
  // The profile run starts its own server: nothing configured outside the repository gates it.
  const profile = fs.readFileSync(path.join(W.WORKFLOWS, 'android-baseline-profile.yml'), 'utf8');
  assert.doesNotMatch(profile, /BASELINE_PROFILE_|secrets\.|vars\./);
  assert.equal(W.job('android-baseline-profile.yml', 'propose').if, undefined, 'propose waits for a server');
});

test('tags build without Gradle cache, and only the build job writes it', () => {
  const build = W.job('android.yml', 'build');
  const gradle = build.steps.find(s => /^gradle\/actions\/setup-gradle@/.test(s.uses ?? ''));
  assert.equal(gradle.with['cache-disabled'], "${{ startsWith(github.ref, 'refs/tags/android-v') }}");
  const fresh = W.step(build, 'Frisches Gradle-Verzeichnis für Etiketten');
  assert.equal(fresh.if, "startsWith(github.ref, 'refs/tags/android-v')");
  assert.match(fresh.run, /GRADLE_USER_HOME=\$RUNNER_TEMP\/[\w-]+" >> "\$GITHUB_ENV"/);
  const setup = W.workflow('actions/android-setup/action.yml').runs.steps.find(s =>
    /^gradle\/actions\/setup-gradle@/.test(s.uses ?? ''),
  );
  assert.deepEqual(setup.with, { 'cache-read-only': true }, 'android-setup writes the cache');
  const writers = W.workflowFiles().flatMap(f =>
    Object.entries(W.workflow(f).jobs)
      .filter(([id]) => !(f === 'android.yml' && id === 'build'))
      .filter(([, j]) =>
        (j.steps ?? []).some(
          s => /^gradle\/actions\/setup-gradle@/.test(s.uses ?? '') && s.with?.['cache-read-only'] !== true,
        ),
      )
      .map(([id]) => `${f}:${id}`),
  );
  assert.deepEqual(writers, [], 'jobs that write the Gradle cache');
});

// The signing jobs hold keys: they check out nothing but the signing scripts, at the commit the
// workflow itself was read from, and run neither Gradle nor a tool of the project.
test('signing and publishing only from main, with keys only in the environments', () => {
  const release = W.workflow('android-release.yml');
  assert.deepEqual(Object.keys(W.triggers(release)).sort(), ['workflow_dispatch', 'workflow_run']);
  assert.deepEqual(W.triggers(release).workflow_run, {
    workflows: [W.workflow('android.yml').name],
    types: ['completed'],
  });
  for (const condition of [
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
  ])
    assert.ok(release.jobs.tag.if.includes(condition), condition);
  assert.equal(release.jobs.signing.needs, 'tag');
  assert.equal(release.jobs.signing.with.real, true);
  assert.equal(release.jobs.signing.uses, './.github/workflows/android-signing.yml');
  assert.equal(release.jobs.signing.secrets, undefined, 'the signer reads its keys from the environments only');
  const android = W.workflow('android.yml');
  assert.equal(android.jobs.signing.with.real, false, 'the build run signs only as a probe');
  assert.doesNotMatch(
    JSON.stringify(android),
    /secrets\.|"environment"/,
    'the build run sees no secret or environment',
  );

  const signing = W.workflow('android-signing.yml');
  assert.deepEqual(Object.keys(W.triggers(signing)), ['workflow_call'], 'only as a reusable workflow');
  assert.equal(signing.jobs.sign.environment, "${{ inputs.real && 'release' || '' }}", 'keys only in the real run');
  assert.equal(signing.jobs.describe.environment, "${{ inputs.real && 'release-beschreibung' || '' }}");
  for (const id of ['sign', 'describe']) {
    const j = signing.jobs[id];
    const checkout = j.steps.find(s => /^actions\/checkout@/.test(s.uses ?? ''));
    assert.deepEqual(
      checkout.with,
      { ref: '${{ github.workflow_sha }}', 'sparse-checkout': '.github/scripts/release', 'persist-credentials': false },
      `${id} checks out only the signing scripts`,
    );
    for (const s of j.steps) {
      assert.doesNotMatch(String(s.run ?? ''), /gradlew|python|tools\//, `${id} runs no project code`);
      for (const rel of W.scriptsOf(s)) {
        assert.match(rel, /^release\//, `${id} runs only signing scripts`);
        assert.doesNotMatch(W.scriptText(rel), /gradlew|python3? |tools\/[\w-]+\.py/, `${rel} runs no project code`);
      }
    }
  }
  // Secrets only in the steps that provide keys, and only in the real run.
  const named = W.workflowFiles()
    .filter(f => f.startsWith('android'))
    .flatMap(f =>
      Object.entries(W.workflow(f).jobs).flatMap(([id, j]) =>
        (j.steps ?? []).filter(s => JSON.stringify(s).includes('secrets.')).map(s => `${f}:${id}:${s.name}`),
      ),
    );
  assert.deepEqual(named.sort(), [
    'android-release.yml:play:Play-Schlüssel bereitstellen',
    'android-signing.yml:describe:Beschreibungsschlüssel bereitstellen',
    'android-signing.yml:sign:Release-Schlüssel bereitstellen',
    'android-signing.yml:sign:Rulesets ohne Umgehung',
    'android-tag.yml:set-tag:Etikett auf den Kopf von main setzen',
  ]);
  assert.equal(
    W.step(signing.jobs.sign, 'Release-Schlüssel bereitstellen').if,
    "inputs.real && steps.route.outputs.route == 'secret'",
  );
  assert.equal(W.step(signing.jobs.describe, 'Beschreibungsschlüssel bereitstellen').if, 'inputs.real');
  assert.deepEqual(Object.values(W.step(signing.jobs.sign, 'Rulesets ohne Umgehung').env), [
    '${{ secrets.REGELN_LESETOKEN }}',
    '${{ github.token }}',
  ]);
  for (const [id, name] of [
    ['sign', 'Environment ist geschützt'],
    ['describe', 'Environment ist geschützt'],
    ['sign', 'Rulesets ohne Umgehung'],
  ])
    assert.equal(W.step(signing.jobs[id], name).if, 'inputs.real', `${id}: ${name} only in the real run`);
  assert.deepEqual(
    [
      W.step(signing.jobs.sign, 'Environment ist geschützt').env.ENVIRONMENT,
      W.step(signing.jobs.describe, 'Environment ist geschützt').env.ENVIRONMENT,
    ],
    ['release', 'release-beschreibung'],
  );
});

test('only what the signing job output is checked, published and attested', () => {
  const release = W.workflow('android-release.yml').jobs;
  assert.deepEqual(release.release.needs, ['tag', 'signing', 'attest'], 'publishes only the checked, signed APK');
  assert.equal(release.release.environment, 'release', 'publishing only after approval');
  assert.deepEqual(
    release.release.permissions,
    { contents: 'write' },
    'the release job only writes, it does not attest',
  );
  assert.deepEqual(W.scriptsOf(W.step(release.release, 'Artefakt gegen die Prüfsummen des Signierjobs')), [
    'release/sums.sh',
  ]);
  assert.ok(
    W.stepIndex(release.release, 'Artefakt gegen die Prüfsummen des Signierjobs') <
      W.stepIndex(release.release, 'BrickInventory.apk als Release bereitstellen'),
  );
  assert.equal(release.release.concurrency.group, 'android-release-newest');
  assert.equal(release.attest.needs, 'signing');
  assert.equal(release.attest.uses, './.github/workflows/android-attestation.yml');
  assert.deepEqual(release.play.permissions, {}, 'the Play job reads nothing of the repository');
  assert.ok(!release.play.steps.some(s => /^actions\/checkout@/.test(s.uses ?? '')), 'the Play job checks out nothing');

  const attestation = W.workflow('android-attestation.yml');
  assert.deepEqual(Object.keys(W.triggers(attestation)), ['workflow_call']);
  const steps = attestation.jobs.attest.steps;
  assert.ok(!steps.some(s => /^actions\/checkout@/.test(s.uses ?? '')), 'the issuer runs no code of the repository');
  const provenance = steps.find(s => /^actions\/attest-build-provenance@[0-9a-f]{40}$/.test(s.uses ?? ''));
  for (const file of ['apk/release/BrickInventory.apk', 'version-signiert.json', 'bundle/release/app-release.aab'])
    assert.ok(provenance.with['subject-path'].includes(`signiert/${file}`), `${file} is not attested`);

  const check = W.workflow('android-signing.yml').jobs['apk-check'];
  assert.equal(check.needs, 'describe');
  assert.equal(check.steps[0].with.ref, '${{ inputs.commit }}', 'checked with the tools of the built commit');
  assert.ok(!JSON.stringify(check).includes('secrets.'));
  const verify = W.scriptText('release/apk-verify.sh');
  for (const tool of ['apk-check.py', 'apk-alignment.py', 'manifest-check.py', 'release-check.py certificate'])
    assert.ok(verify.includes(`tools/${tool}`), `the APK check runs ${tool}`);
});
