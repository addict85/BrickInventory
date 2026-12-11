#!/usr/bin/env node
// Takes over Dependabot's base-image updates (Dockerfile*, compose.yaml under Web-App/) once every
// check on the PR is green, then starts CI and the image build on main. A merge with GITHUB_TOKEN
// starts no workflows by itself, a workflow_dispatch does: hence the explicit start.
// The docker-hub approval of the build stays with a person.

const DEPENDABOT = 'dependabot[bot]';
const IMAGE_FILE = /^Web-App\/(Dockerfile(\.[A-Za-z0-9_-]+)?|compose\.yaml)$/;
const DONE = new Set(['success', 'skipped', 'neutral']);

/** Whether the PR may be merged now; `why` says what holds it back. */
function verdict({ pr, files, checks, sha, repo }) {
  if (!pr) return { merge: false, why: 'no open PR for this branch' };
  if (pr.user?.login !== DEPENDABOT) return { merge: false, why: `PR by ${pr.user?.login}, not Dependabot` };
  if (pr.head?.repo?.full_name !== repo) return { merge: false, why: 'PR from another repository' };
  if (pr.head?.sha !== sha) return { merge: false, why: 'the PR has a newer commit' };
  const foreign = files.filter(f => !IMAGE_FILE.test(f));
  if (!files.length || foreign.length) return { merge: false, why: `changes more than image pins: ${foreign}` };
  if (!checks.length) return { merge: false, why: 'no checks yet' };
  // A running check has no conclusion yet and waits like a red one.
  const red = checks.filter(c => !DONE.has(c.conclusion));
  if (red.length) return { merge: false, why: `checks not green or still running: ${red.map(c => c.name)}` };
  return { merge: true, why: 'all checks green' };
}

async function api(path, method = 'GET', body) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const pause = ms => new Promise(r => setTimeout(r, ms));

/** CI on main's head, started by hand; resolves with its conclusion. */
async function ciOnMain(head, deadline) {
  await api('actions/workflows/web-ci.yml/dispatches', 'POST', { ref: 'main' });
  while (Date.now() < deadline) {
    await pause(30_000);
    const { workflow_runs: runs } = await api(
      `actions/workflows/web-ci.yml/runs?event=workflow_dispatch&head_sha=${head}&per_page=1`,
    );
    if (runs[0]?.status === 'completed') return runs[0].conclusion;
  }
  return 'timed out';
}

async function main() {
  const { GITHUB_REPOSITORY: repo, BRANCH: branch, SHA: sha } = process.env;
  const owner = repo.split('/')[0];
  const [pr] = await api(`pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  const files = pr ? (await api(`pulls/${pr.number}/files?per_page=100`)).map(f => f.filename) : [];
  const checks = pr ? (await api(`commits/${sha}/check-runs?per_page=100`)).check_runs : [];
  const v = verdict({ pr, files, checks, sha, repo });
  console.log(`${branch}: ${v.why}`);
  if (!v.merge) return;

  await api(`pulls/${pr.number}/merge`, 'PUT', { merge_method: 'merge', sha });
  const head = (await api('commits/main')).sha;
  console.log(`#${pr.number} merged; CI on main ${head}`);
  const ci = await ciOnMain(head, Date.now() + 35 * 60_000);
  if (ci !== 'success') throw new Error(`CI on main ${head}: ${ci} — no image built`);
  await api('actions/workflows/docker-publish.yml/dispatches', 'POST', { ref: 'main' });
  console.log('Image build started; it waits for the docker-hub approval.');
}

if (require.main === module)
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });

module.exports = { verdict };
