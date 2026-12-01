#!/usr/bin/env node
// Release and signing properties of the workflows that zizmor does not express: who may trigger a
// signed artifact, which job holds keys, and that checks run on a digest before it is signed or
// tagged. Pinning, token rights, credentials and cache poisoning are zizmor's (security.yml).
// Run from Web-App/ (it reads the yaml package there): node ../.github/scripts/release-guard.js
// Counter-checks (01.12.2026, each alone): head_repository dropped from docker-publish check.if,
// sparse-checkout widened to .github/scripts in android-signing, no-cache: false → each red.
const fs = require('node:fs');
const path = require('node:path');
const YAML = require(require.resolve('yaml', { paths: [process.cwd()] }));

const DIR = path.join(__dirname, '..', 'workflows');
const wf = f => YAML.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const failures = [];
const must = (ok, what) => ok || failures.push(what);
const index = (job, name) => job.steps.findIndex(s => s.name === name || s.id === name);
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
must(index(merge, 'manifest') < index(merge, 'Lücken im veröffentlichten Digest'), 'Trivy before the manifest');
must(index(merge, 'Lücken im veröffentlichten Digest') < index(merge, 'signature'), 'signature before Trivy');
for (const n of ['Herkunft bescheinigen', 'Stückliste bescheinigen'])
  must(index(merge, 'signature') < index(merge, n) && index(merge, n) < index(merge, 'tags'), `${n} not between signature and tags`);
for (const [id, j] of Object.entries(docker.jobs))
  must(!json(j).includes('secrets.DOCKERHUB_') || j.environment === 'docker-hub', `${id} reads DOCKERHUB_* outside docker-hub`);

// Android: the build run sees no secret; only android-release.yml signs, from main of this repository.
const android = wf('android.yml');
must(!/secrets\.|"environment"/.test(json(android)), 'android.yml uses a secret or an environment');
must(android.jobs.signing.with.real === false, 'android.yml signs for real');
const release = wf('android-release.yml');
for (const c of [...FROM_MAIN_HERE, "github.event.workflow_run.conclusion == 'success'", "github.ref == 'refs/heads/main'"])
  must(release.jobs.tag.if.includes(c), `android-release tag.if lacks: ${c}`);
must(release.jobs.signing.secrets === undefined, 'android-release passes secrets to the signer');
must(json(release.jobs.release.needs) === json(['tag', 'signing', 'attest']), 'release does not wait for tag, signing, attest');
must(release.jobs.release.environment === 'release', 'release publishes without the release environment');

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

for (const f of failures) console.error(`::error::release guard: ${f}`);
console.log(`[release-guard] ${failures.length ? `${failures.length} violated` : 'all properties hold'}`);
process.exit(failures.length ? 1 : 0);
