#!/usr/bin/env node
// Release and signing properties that zizmor does not express: who may trigger a signed artifact,
// which job holds keys, that checks run on a digest before it is signed or tagged, which bytes the
// images and the app bundle are built from, and that no APK is signed or published. Steps are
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

// A release tag builds nothing: the tag push only starts the run on main, which tags the digest main
// signed after checking that signature; only a job without secrets writes the release record.
must(json(docker.on.push) === json({ tags: ['v[0-9]+.[0-9]+.[0-9]+'] }), 'docker-publish reacts to a push other than a release tag');
const dispatch = docker.jobs['release-dispatch'];
must(json(dispatch.permissions) === json({ actions: 'write' }) && !dispatch.environment && !json(dispatch).includes('secrets.'), 'release-dispatch holds more than actions: write');
must(/--ref main -f release=/.test(read('.github/scripts/docker/release-dispatch.sh')), 'release-dispatch.sh does not start the run on main');
must(/WORKFLOW_REF" != refs\/heads\/main/.test(read('.github/scripts/docker/release-gate.sh')), 'release-gate.sh releases from a run outside main');
const gateSteps = docker.jobs.check.steps;
must(gateSteps.some(s => s.with?.path === 'from-main' && s.with.ref === '${{ github.workflow_sha }}'), 'docker-publish check does not fetch the release gate from main');
for (const s of gateSteps.filter(s => /release-gate|repo-protected/.test(s.run ?? '')))
  must(s.run.startsWith('bash from-main/'), `docker-publish check runs the tag's own script: ${s.run}`);
const promote = docker.jobs.promote;
must(!json(promote).includes('build-push-action'), 'docker-publish promote builds an image');
must(index(promote, 'verify') >= 0 && index(promote, 'verify') < index(promote, 'tags'), 'promote tags before checking the signature');
const promoteScript = read('.github/scripts/docker/promote.sh');
must(promoteScript.includes('--certificate-identity "$IDENTITY"') && promoteScript.includes('docker-publish.yml@refs/heads/main'), 'promote.sh does not check the signature from main');
const record = docker.jobs['github-release'];
must(json(record.needs) === json(['check', 'promote']), 'the release record does not wait for promote');
must(json(record.permissions) === json({ contents: 'write' }) && !json(record).includes('secrets.'), 'github-release holds more than contents: write');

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
// Play gets only an attested bundle; the release record follows only a delivered bundle and an attested free build.
must(json(release.jobs.play.needs) === json(['tag', 'signing', 'attest']), 'play does not wait for tag, signing, attest');
must(
  json(release.jobs.release.needs) === json(['tag', 'signing', 'play', 'foss-sign', 'foss-attest']),
  'release does not wait for tag, signing, play, foss-sign, foss-attest',
);
// Without a key there is no free build; a signed one is never published without its attestation.
must(release.jobs['foss-attest'].if === "needs.foss-sign.outputs.sha256_apk != ''", 'foss-attest is skipped for another reason than an unsigned free build');
must(
  release.jobs.release.if ===
    "!cancelled() && needs.play.result == 'success' && needs.foss-sign.result == 'success' && (needs.foss-attest.result == 'success' || needs.foss-sign.outputs.sha256_apk == '')",
  'the release record appears without a delivered bundle or with an unattested free build',
);
for (const id of ['play', 'release', 'foss-sign']) must(release.jobs[id].environment === 'release', `${id} runs without the release environment`);
// The free build: built without secrets, signed with its own key by the script at main only, attested by a file without project code.
must(!/secrets\.|environment/.test(json(release.jobs['foss-build'])), 'foss-build sees a secret');
must(release.jobs['foss-attest'].uses === './.github/workflows/android-foss-attestation.yml', 'the free build is not attested');
must(json(release.jobs['foss-attest'].needs) === json('foss-sign'), 'the free build is attested before it is signed');
// Each secret in exactly one step: the upload key where the bundle is signed, the Play account where it is delivered.
const secretSteps = name =>
  ['android.yml', 'android-signing.yml', 'android-release.yml', 'android-attestation.yml'].flatMap(file =>
    Object.entries(wf(file).jobs).flatMap(([id, j]) =>
      (j.steps ?? []).filter(st => json(st).includes(`secrets.${name}`)).map(st => `${file}:${id}:${st.id}`),
    ),
  );
must(json(secretSteps('PLAY_SERVICE_ACCOUNT_JSON')) === json(['android-release.yml:play:play_key']), `PLAY_SERVICE_ACCOUNT_JSON in ${secretSteps('PLAY_SERVICE_ACCOUNT_JSON')}`);
for (const key of ['UPLOAD_KEYSTORE_BASE64', 'UPLOAD_KEYSTORE_PASSWORT', 'UPLOAD_KEY_ALIAS', 'UPLOAD_KEY_PASSWORT'])
  must(json(secretSteps(key)) === json(['android-signing.yml:sign:keys']), `${key} in ${secretSteps(key)}`);
for (const key of ['FOSS_KEYSTORE_BASE64', 'FOSS_KEYSTORE_PASSWORD', 'FOSS_KEY_ALIAS', 'FOSS_KEY_PASSWORD'])
  must(json(secretSteps(key)) === json(['android-release.yml:foss-sign:foss_sign']), `${key} in ${secretSteps(key)}`);
const filter = android.jobs.changes.steps.find(s => s.id === 'filter')?.with?.filters ?? '';
for (const p of ['.github/workflows/android*.yml', '.github/scripts/release/**', '.github/scripts/android/**'])
  must(filter.includes(`'${p}'`), `android.yml path filter misses ${p}`);

// The jobs with a key hold only the release scripts, at the workflow's own commit, no project code.
const signing = wf('android-signing.yml');
must(json(Object.keys(signing.on)) === json(['workflow_call']), 'android-signing.yml has its own trigger');
must(signing.jobs.sign.environment === "${{ inputs.real && 'release' || '' }}", 'sign: keys outside the real run');
for (const [id, j, scripts] of [
  ['sign', signing.jobs.sign, '.github/scripts/release'],
  ['play', release.jobs.play, '.github/scripts/release'],
  ['foss-sign', release.jobs['foss-sign'], '.github/scripts/foss'],
]) {
  const checkout = j.steps.find(s => /^actions\/checkout@/.test(s.uses ?? '')).with;
  must(checkout.ref === '${{ github.workflow_sha }}', `${id} checks out another commit`);
  must(checkout['sparse-checkout'] === scripts, `${id} checks out more than the signing scripts`);
  for (const s of j.steps) must(!/gradlew|python|tools\//.test(s.run ?? ''), `${id} runs project code: ${s.name}`);
}
for (const file of ['android.yml', 'android-signing.yml', 'android-release.yml', 'android-attestation.yml', 'android-foss-attestation.yml'])
  for (const [id, j] of Object.entries(wf(file).jobs))
    must(!j['runs-on'] || j['runs-on'] === 'ubuntu-24.04', `${file}:${id} runs on a changing image`);

// The bundle goes only to Google Play: no release script signs an APK or uploads to a release, and the bundle is
// checked against the app certificate before it leaves. The one APK is the free build, signed by
// .github/scripts/foss with its own key and checked against ANDROID_FOSS_CERT_SHA256; publish.sh attaches only it.
const releaseScripts = fs.readdirSync(path.join(ROOT, '.github/scripts/release')).map(f => [f, read(`.github/scripts/release/${f}`)]);
for (const [f, text] of releaseScripts) {
  must(!/apksigner[^\n]*\bsign\b|zipalign -f/.test(text), `${f} signs an APK`);
  must(!/gh release upload|gh release create "\$\w+" "?\$/.test(text), `${f} attaches a file to a release`);
}
must(/jarsigner -keystore "\$S\/upload\.jks"/.test(read('.github/scripts/release/sign.sh')), 'sign.sh does not sign with the upload key');
const fossSign = read('.github/scripts/foss/sign-apk.sh');
must(/apksigner" sign --ks "\$S\/foss\.jks"/.test(fossSign) && !/upload/i.test(fossSign.replace(/^#.*$/gm, '')), 'sign-apk.sh signs with another key than its own');
must(/\[ "\$CERT" != "\$EXPECTED" \]/.test(fossSign), 'sign-apk.sh does not compare the certificate');
must(/set -- "\$FOSS_DIR"\/BrickInventory-foss-\*\.apk/.test(read('.github/scripts/release/publish.sh')), 'publish.sh attaches more than the free build');
must(/release-check\.py bundle .* tools\/release-certificate\.sha256/.test(read('.github/scripts/release/release-verify.sh')), 'release-verify.sh does not compare the bundle with the app certificate');
must(index(signing.jobs.check, 'verify') >= 0 && json(signing.jobs.check.needs) === json('sign'), 'the bundle is not checked after signing');
const cert = read('Android-App/tools/release-certificate.sha256')
  .split('\n')
  .map(z => /^([0-9a-f]{64})\s+# play$/.exec(z)?.[1])
  .find(Boolean);
must(read('docs/ANDROID-RELEASE.md').includes(`SHA-256 ${cert}`), 'docs/ANDROID-RELEASE.md does not name the certificate');
must(read('.github/scripts/release/publish.sh').includes('tools/release-certificate.sha256'), 'publish.sh does not name the app certificate');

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
must(/^git add 'Android-App\/\*\/src\/test\/screenshots\/\*\.png' 'docs\/screenshots\/android\/\*\.png'$/m.test(screenshots), 'commit-screenshots.sh adds more than screenshots');
// The old references go from every subfolder: an upload of the top level alone would delete the others for good.
must(json(jobs.screenshots).includes('Android-App/*/src/test/screenshots/**/*.png'), 'the recording leaves out subfolders');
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
