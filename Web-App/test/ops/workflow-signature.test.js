/**
 * docker-publish.yml signs exactly the manifest the push created: the digest comes from the
 * output of `imagetools create`, not from a later resolution of a tag, and tags come last. The
 * scripts of .github/scripts/docker run in bash; `docker` and `cosign` are stand-ins.
 *
 * Counter-checks (measured 01.12.2026, each alone, then reverted):
 *   A  sign.sh signs `$IMAGE:latest` instead of `$IMAGE@$DIGEST` → red “the digest from the push is signed”
 *   B  push-manifest.sh: `--metadata-file …` removed → red “the digest from the push is signed” (no digest)
 *   C  push-manifest.sh: `-t "$IMAGE:latest"` added to the push → red “before the signature the image
 *      carries no tag”
 *   D  push-manifest.sh: the comparison `[ "$DIGEST" = "$EXPECTED" ]` removed → red “a digest other
 *      than in the dry run aborts”
 *   E  set-tags.sh: the re-check `[ "$ACTUAL" = "$DIGEST" ]` removed → red “a moved tag aborts”
 *   F  push-manifest.sh: the platform loop removed → red “a manifest without arm64 aborts”
 *   G  credentials.sh: the message back to „Secrets and variables -> Actions“ → red “… names the
 *      environment secrets”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../helpers/workflows');

const IMAGE = 'addict85/brickinventory';
const INDEX = '{"schemaVersion":2,"manifests":[]}';
const FROM_PUSH = `sha256:${crypto.createHash('sha256').update(INDEX).digest('hex')}`,
  REASSIGNED = 'sha256:' + 'b'.repeat(64);

/** A digest folder and docker/cosign stand-ins that record their calls.
 * @param {import('node:test').TestContext} t
 */
function sandbox(
  t,
  { metaWithDigest = true, pushed = FROM_PUSH, inspection = REASSIGNED, platforms = ['amd64', 'arm64'] } = {},
) {
  const dir = W.scratch(t, 'signature-');
  const digests = path.join(dir, 'digests');
  fs.mkdirSync(digests);
  fs.writeFileSync(path.join(digests, 'c'.repeat(64)), '');
  const meta = metaWithDigest ? JSON.stringify({ 'containerimage.descriptor': { digest: pushed } }) : '{}';
  const raw = JSON.stringify({ manifests: platforms.map(a => ({ platform: { os: 'linux', architecture: a } })) });
  const bin = W.fakeBin(t, {
    docker: `echo "docker $*" >> "${dir}/calls"
if [ "$2" = imagetools ] && [ "$3" = create ]; then
  case " $* " in (*" --dry-run "*) printf '%s' '${INDEX}'; exit 0 ;; esac
  while [ $# -gt 0 ]; do [ "$1" = --metadata-file ] && printf '%s' '${meta}' > "$2"; shift; done
  exit 0
fi
if [ "$2" = imagetools ] && [ "$3" = inspect ]; then
  case " $* " in (*" --raw "*) printf '%s' '${raw}' ;; (*) echo '{"digest":"${inspection}"}' ;; esac
fi
exit 0`,
    cosign: `echo "cosign $*" >> "${dir}/calls"`,
  });
  const calls = () => fs.readFileSync(path.join(dir, 'calls'), 'utf8').split('\n').filter(Boolean);
  /** @param {string} rel */
  const run = (rel, env = {}) =>
    W.runScript(t, rel, {
      cwd: digests,
      bin,
      env: { IMAGE, EXPECTED_PLATFORMS: 'linux/amd64 linux/arm64', ...env },
    });
  return { run, calls };
}

/** The `-t` targets of all real (not dry-run) calls of `imagetools create`.
 * @param {string[]} calls
 */
const pushedTags = calls =>
  calls
    .filter(
      (/** @type {string} */ line) => line.startsWith('docker buildx imagetools create') && !line.includes('--dry-run'),
    )
    .flatMap((/** @type {string} */ line) => [...line.matchAll(/-t (\S+)/g)].map(m => m[1]));

test('the digest from the push is signed, and before that the image carries no tag', t => {
  const s = sandbox(t);
  const m = s.run('docker/push-manifest.sh');
  assert.equal(m.status, 0, m.log);
  assert.equal(m.out.digest, FROM_PUSH, 'the digest from the push is signed');
  assert.deepEqual(pushedTags(s.calls()), [`${IMAGE}@${FROM_PUSH}`], 'before the signature the image carries no tag');
  const sig = s.run('docker/sign.sh', { DIGEST: m.out.digest });
  assert.equal(sig.status, 0, sig.log);
  assert.deepEqual(
    s.calls().filter(line => line.startsWith('cosign')),
    [`cosign sign --yes --recursive ${IMAGE}@${FROM_PUSH}`],
    'the digest from the push is signed',
  );
  assert.equal(sig.out.digest, FROM_PUSH, 'the attestations hang on the same digest');
});

test('without a digest, with another digest than in the dry run or without a platform the push aborts', t => {
  const none = sandbox(t, { metaWithDigest: false }).run('docker/push-manifest.sh');
  assert.equal(none.status, 1, none.log);
  assert.match(none.log, /No digest in the output of the push/);
  const other = sandbox(t, { pushed: REASSIGNED }).run('docker/push-manifest.sh');
  assert.equal(other.status, 1, 'a digest other than in the dry run aborts');
  assert.equal(other.out.digest, undefined);
  const amd = sandbox(t, { platforms: ['amd64', 'unknown'] }).run('docker/push-manifest.sh');
  assert.equal(amd.status, 1, 'a manifest without arm64 aborts');
  assert.match(amd.log, /Missing in the published manifest: linux\/arm64/);
  assert.equal(sandbox(t).run('docker/sign.sh', { DIGEST: '' }).status, 1, 'without a digest nothing is signed');
});

test('tags point to the signed digest, and a moved tag aborts', t => {
  const tags = [`${IMAGE}:latest`, `${IMAGE}:sha-1a2b3c4`];
  const s = sandbox(t, { inspection: FROM_PUSH });
  const r = s.run('docker/set-tags.sh', { DIGEST: FROM_PUSH, META: JSON.stringify({ tags }) });
  assert.equal(r.status, 0, r.log);
  assert.equal(
    s.calls().find(line => line.startsWith('docker buildx imagetools create')),
    `docker buildx imagetools create ${tags.map(x => `-t ${x}`).join(' ')} ${IMAGE}@${FROM_PUSH}`,
  );
  const moved = sandbox(t, { inspection: REASSIGNED }).run('docker/set-tags.sh', {
    DIGEST: FROM_PUSH,
    META: JSON.stringify({ tags: [`${IMAGE}:latest`] }),
  });
  assert.equal(moved.status, 1, 'a moved tag aborts');
  assert.match(moved.log, /points to sha256:b+ instead of/);
});

test('missing Docker Hub credentials stop the build with a hint to the environment secrets', t => {
  assert.equal(W.runScript(t, 'docker/credentials.sh', { env: { USER_NAME: 'n', TOKEN: 't' } }).status, 0);
  const without = W.runScript(t, 'docker/credentials.sh', { env: { USER_NAME: '', TOKEN: '' } });
  assert.equal(without.status, 1, 'without secrets the step aborts');
  assert.match(without.stdout, /Environments -> docker-hub/, 'the message names the environment secrets');
});
