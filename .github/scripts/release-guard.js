#!/usr/bin/env node
// Release and signing properties that zizmor does not express: who may trigger a signed artifact,
// which job holds keys, that checks run on a digest before it is signed or tagged, which bytes the
// images and the APK are built from, and that the release scripts sign with pinned tools. Steps are
// found by `id`, never by their (German) display name. Pinning of actions, token rights, credentials
// and cache poisoning are zizmor's (security.yml).
// Run from Web-App/ (it reads the yaml package there): node ../.github/scripts/release-guard.js
const fs = require('node:fs');
const path = require('node:path');
const YAML = require(require.resolve('yaml', { paths: [process.cwd()] }));

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const wf = f => YAML.parse(read(`.github/workflows/${f}`));
const failures = [];
const must = (ok, what) => ok || failures.push(what);
const index = (job, id) => job.steps.findIndex(s => s.id === id);
const json = x => JSON.stringify(x ?? {});
const FROM_MAIN_HERE = [
  "github.event.workflow_run.event == 'push'",
  'github.event.workflow_run.head_repository.full_name == github.repository',
];

// Docker image: only from a push to main of this repository, built without cache, checked before signing.
const docker = wf('docker-publish.yml');
for (const c of [...FROM_MAIN_HERE, "github.event.workflow_run.head_branch == 'main'"])
  must(docker.jobs.check.if.includes(c), `docker-publish check.if lacks: ${c}`);
const build = docker.jobs.build.steps.find(s => s.id === 'build').with;
must(build['no-cache'] === true && !build['cache-from'], 'docker-publish build reads a cache');
const merge = docker.jobs.merge;
for (const id of ['manifest', 'trivy', 'signature', 'provenance', 'sbom-attest', 'tags'])
  must(index(merge, id) >= 0, `docker-publish merge has no step ${id}`);
must(index(merge, 'manifest') < index(merge, 'trivy'), 'Trivy before the manifest');
must(index(merge, 'trivy') < index(merge, 'signature'), 'signature before Trivy');
for (const id of ['provenance', 'sbom-attest'])
  must(index(merge, 'signature') < index(merge, id) && index(merge, id) < index(merge, 'tags'), `${id} not between signature and tags`);
// The manual tag input reaches a shell only through env, never as an expression in a script.
const places = (v, at = '') =>
  typeof v === 'string' ? [[at, v]] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => places(x, `${at}/${k}`)) : [];
const tagInput = places(docker).filter(([, v]) => v.includes('inputs.tag')).map(([at]) => at);
must(tagInput.length === 1 && /\/env\/\w+$/.test(tagInput[0]), `docker-publish: inputs.tag outside env: ${tagInput}`);
for (const [id, j] of Object.entries(docker.jobs))
  must(!json(j).includes('secrets.DOCKERHUB_') || j.environment === 'docker-hub', `${id} reads DOCKERHUB_* outside docker-hub`);

// The images start from bases pinned by digest; the app image carries its start scripts.
const froms = file => [...read(file).matchAll(/^FROM\s+(\S+)/gm)].map(m => m[1]);
for (const [file, base, n] of [
  ['Web-App/Dockerfile', 'node', 2],
  ['Web-App/Dockerfile.caddy', 'caddy', 2],
  ['Web-App/Dockerfile.postgres', 'postgres', 1],
]) {
  const f = froms(file);
  must(f.length === n && f.every(b => new RegExp(`^${base}:[\\w.-]+@sha256:[0-9a-f]{64}$`).test(b)), `${file}: base not by digest: ${f}`);
}
// Every container a workflow starts (services, job container, ZAP's image) is pinned by digest too: a
// moved tag would run foreign code next to the test database or the server under test.
const DIGEST = /^[\w./-]+(:[\w.-]+)?@sha256:[0-9a-f]{64}$/;
for (const file of fs.readdirSync(path.join(ROOT, '.github/workflows')).filter(f => /\.ya?ml$/.test(f)))
  for (const [id, j] of Object.entries(wf(file).jobs)) {
    const images = [
      ...Object.values(j.services ?? {}).map(sv => sv.image),
      typeof j.container === 'string' ? j.container : j.container?.image,
      ...(j.steps ?? []).flatMap(st => [
        st.with?.docker_name,
        /^docker:\/\//.test(st.uses ?? '') ? st.uses.slice('docker://'.length) : undefined,
        ...Object.entries(st.env ?? {}).filter(([k]) => /_IMAGE$/.test(k)).map(([, v]) => v),
      ]),
    ].filter(i => typeof i === 'string' && !i.includes('${{'));
    for (const i of images) must(DIGEST.test(i), `${file}:${id}: image not by digest: ${i}`);
  }
must(/^RUN xcaddy build v\d+\.\d+\.\d+ /m.test(read('Web-App/Dockerfile.caddy')), 'Dockerfile.caddy: xcaddy without a fixed version');
const copied = [...read('Web-App/Dockerfile').matchAll(/^COPY (?!--from)(.*) \.\/$/gm)].flatMap(m => m[1].split(/\s+/));
for (const s of ['docker-entrypoint.sh', 'create-keys.sh', 'data-permissions.sh'])
  must(copied.includes(s), `Dockerfile: ${s} is not in the image`);

// The pull-request path of the web suite (web-changes.sh) and the push filter list the same paths.
const pushPaths = wf('web-ci.yml').on.push.paths;
const prPaths = [...(/^PATHS=\(\n([\s\S]*?)\n\)/m.exec(read('.github/scripts/web-changes.sh'))?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1]);
must(json(prPaths) === json(pushPaths), `web-changes.sh and web-ci.yml's push filter differ: ${json(prPaths)} vs ${json(pushPaths)}`);

// One Node major version: the image, CI (setup action and docker-publish), .nvmrc and @types/node.
const nodeMajors = {
  Dockerfile: froms('Web-App/Dockerfile').map(b => /^node:(\d+)/.exec(b)?.[1]),
  'web-setup action': [/node-version:\s*'(\d+)'/.exec(read('.github/actions/web-setup/action.yml'))?.[1]],
  'docker-publish.yml': [/node-version:\s*'(\d+)'/.exec(read('.github/workflows/docker-publish.yml'))?.[1]],
  '.nvmrc': [/^v?(\d+)/.exec(read('Web-App/.nvmrc').trim())?.[1]],
  '@types/node': [/^\^?(\d+)\./.exec(JSON.parse(read('Web-App/package.json')).devDependencies['@types/node'])?.[1]],
};
const majors = new Set(Object.values(nodeMajors).flat());
must(majors.size === 1 && !majors.has(undefined), `Node major versions differ: ${json(nodeMajors)}`);

// Android: the build run sees no secret; only android-release.yml signs, from main of this repository.
const android = wf('android.yml');
must(!/secrets\.|"environment"/.test(json(android)), 'android.yml uses a secret or an environment');
must(android.jobs.signing.with.real === false, 'android.yml signs for real');
const release = wf('android-release.yml');
for (const c of [...FROM_MAIN_HERE, "github.event.workflow_run.conclusion == 'success'", "github.ref == 'refs/heads/main'"])
  must(release.jobs.tag.if.includes(c), `android-release tag.if lacks: ${c}`);
// Only `inherit`, no explicit secrets: the environment secrets reach the called jobs only that way,
// and the caller itself has no environment, so it cannot hold any key to pass on.
must(release.jobs.signing.secrets === 'inherit', 'android-release passes anything but inherit to the signer');
must(json(release.jobs.release.needs) === json(['tag', 'signing', 'attest']), 'release does not wait for tag, signing, attest');
must(release.jobs.release.environment === 'release', 'release publishes without the release environment');
const filter = android.jobs.changes.steps.find(s => s.id === 'filter')?.with?.filters ?? '';
for (const p of ['.github/workflows/android*.yml', '.github/scripts/release/**', '.github/scripts/android/**'])
  must(filter.includes(`'${p}'`), `android.yml path filter misses ${p}`);

// The signing jobs hold keys: only the signing scripts, at the workflow's own commit, no project code.
const signing = wf('android-signing.yml');
must(json(Object.keys(signing.on)) === json(['workflow_call']), 'android-signing.yml has its own trigger');
must(signing.jobs.sign.environment === "${{ inputs.real && 'release' || '' }}", 'sign: keys outside the real run');
for (const id of ['sign', 'describe']) {
  const j = signing.jobs[id];
  const checkout = j.steps.find(s => /^actions\/checkout@/.test(s.uses ?? '')).with;
  must(checkout.ref === '${{ github.workflow_sha }}', `${id} checks out another commit`);
  must(checkout['sparse-checkout'] === '.github/scripts/release', `${id} checks out more than the signing scripts`);
  for (const s of j.steps) must(!/gradlew|python|tools\//.test(s.run ?? ''), `${id} runs project code: ${s.name}`);
}
for (const file of ['android.yml', 'android-signing.yml', 'android-release.yml', 'android-attestation.yml'])
  for (const [id, j] of Object.entries(wf(file).jobs))
    must(!j['runs-on'] || j['runs-on'] === 'ubuntu-24.04', `${file}:${id} runs on a changing image`);

// sign.sh: pinned build tools, a probe APK nobody installs, a description valid for seven days, no PEM export.
const sign = read('.github/scripts/release/sign.sh');
must(/TOOLS="\$ANDROID_HOME\/build-tools\/\d+\.\d+\.\d+"/.test(sign), 'sign.sh: build tools "the newest of the image"');
must(
  /[0-9a-f]{64} "\$TOOLS\/zipalign"[\s\\]+[0-9a-f]{64} "\$TOOLS\/lib\/apksigner\.jar"[\s\\]+\| sha256sum -c -/.test(sign),
  'sign.sh: the signing tools are not pinned',
);
must(
  /if \[ "\$REAL" != "true" \]; then\n\s+mv "\$APK_OUT" "\$OUT_DIR\/apk\/release\/BrickInventory\.apk\.probe-nicht-installieren"/.test(sign),
  'sign.sh: the probe APK keeps an installable name',
);
must(/\$\(\(ISSUED \+ 7 \* 86400\)\)/.test(sign), 'sign.sh: the description is not valid for seven days');
must(!/openssl pkcs12|-exportcert|version\.sig/.test(sign), 'sign.sh: PEM export of the APK key');
const cert = read('Android-App/tools/release-certificate.sha256')
  .split('\n')
  .map(z => z.split('#')[0].trim())
  .find(z => /^[0-9a-f]{64}$/.test(z));
must(read('docs/ANDROID-RELEASE.md').includes(`SHA-256 ${cert}`), 'docs/ANDROID-RELEASE.md does not name the certificate');
const publish = read('.github/scripts/release/publish.sh');
for (const s of ['tools/release-certificate.sha256', 'Signierzertifikat SHA-256: \\`$CERT\\`', 'apksigner verify --print-certs'])
  must(publish.includes(s), `publish.sh without “${s}”`);

// New checksums decide which bytes the build accepts: they come as a pull request, never as a push.
const jobs = android.jobs;
must(json(jobs['checksums-propose'].permissions) === json({ contents: 'write', 'pull-requests': 'write' }), 'checksums-propose permissions');
const writers = Object.entries(jobs).filter(([, j]) => j.permissions?.['pull-requests'] === 'write').map(([id]) => id);
must(json(writers) === json(['checksums-propose']), `only the proposing job opens pull requests: ${writers}`);
must(json(jobs['checksums-summary'].permissions) === json({ contents: 'read' }), 'the summary is created with write access');
must(!json(jobs['checksums-summary']).includes('gradle'), 'the summary runs Gradle');
must(/tools\/checksum-compare\.py/.test(read('.github/scripts/android/checksums-summary.sh')), 'checksums-summary.sh does not compare');
const propose = read('.github/scripts/android/propose.sh');
const proposeChecksums = read('.github/scripts/android/propose-checksums.sh');
must(/git push origin "HEAD:refs\/heads\/\$BRANCH"/.test(propose), 'propose.sh does not push its own branch');
must(/gh pr create --base "\$GITHUB_REF_NAME" --head "\$BRANCH"/.test(propose), 'propose.sh opens no pull request');
must(!/HEAD:\$GITHUB_REF_NAME|python|gradlew/.test(propose + proposeChecksums), 'a tool runs with write access');
must(/BRANCH="checksums\/\$GITHUB_RUN_ID"/.test(proposeChecksums), 'checksums are proposed on a shared branch');
const screenshots = read('.github/scripts/android/commit-screenshots.sh');
must(/89504e470d0a1a0a/.test(screenshots), 'commit-screenshots.sh checks in more than PNG');
must(/git add Android-App\/\*\/src\/test\/screenshots\/\*\.png/.test(screenshots), 'commit-screenshots.sh adds more than screenshots');
must(jobs['screenshots-commit'].if === "github.ref != 'refs/heads/main'", 'screenshots are committed on main');

// The name of the release APK stands in ONE place: Gradle assigns it, workflows and scripts only name it.
const gradle = read('Android-App/build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/AppRelease.kt');
const targets = [...gradle.matchAll(/val target = File\(dir,\s*"([^"]+\.apk)"\)/g)].map(m => m[1]);
must(targets.length === 1, `APK target names in AppRelease.kt: ${targets}`);
const built = gradle.slice(gradle.indexOf('val built ='), gradle.indexOf('if (built != null)'));
must(built.includes('app-release.apk') && built.indexOf('app-release.apk') < built.indexOf('app-release-unsigned.apk'), 'Gradle does not prefer the signed APK');
const texts = [
  ...['android.yml', 'android-signing.yml', 'android-release.yml'].map(f => read(`.github/workflows/${f}`)),
  ...fs.readdirSync(path.join(ROOT, '.github/scripts/release')).map(f => read(`.github/scripts/release/${f}`)),
].join('\n');
const agp = new Set(['app-release.apk', 'app-release-unsigned.apk', 'app-debug.apk']);
const named = new Set([...texts.matchAll(/(?<!RUNNER_TEMP\/)\b[\w.-]+\.apk\b/g)].map(m => m[0]).filter(n => !agp.has(n) && !n.includes('$')));
must(json([...named]) === json(targets.slice(0, 1)), `Gradle and the release mean different files: ${[...named]}`);
must(!/^\s*(mv|cp)\s+\S*app-release\S*\.apk\s/m.test(texts), 'a script renames the APK again');
const uploads = Object.values(jobs).flatMap(j => (j.steps ?? []).filter(s => /upload-artifact@/.test(s.uses ?? '')));
must(uploads.length > 0 && !uploads.some(s => String(s.with?.path).includes(targets[0])), 'the APK hangs on an artifact and comes out as a zip');

for (const f of failures) console.error(`::error::release guard: ${f}`);
console.log(`[release-guard] ${failures.length ? `${failures.length} violated` : 'all properties hold'}`);
process.exit(failures.length ? 1 : 0);
