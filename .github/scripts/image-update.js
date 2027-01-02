#!/usr/bin/env node
// Takes over Dependabot's base-image updates (Dockerfile* and the compose files under Web-App/) once every
// check on the PR is green and its commits are a day old, then starts CI and the image build on main. A merge with GITHUB_TOKEN
// starts no workflows by itself, a workflow_dispatch does: hence the explicit start.
// The docker-hub approval of the build stays with a person.

const DEPENDABOT = 'dependabot[bot]';
const IMAGE_FILE = /^Web-App\/(Dockerfile(\.[A-Za-z0-9_-]+)?|compose(\.demo|\.test-db)?\.yaml)$/;
/** Dependabot commits through GitHub, which signs; `web-flow` is GitHub's own committer. */
const COMMITTERS = new Set([DEPENDABOT, 'web-flow']);
const IMAGE_BRANCH = /^dependabot\/docker(_compose)?\//;
/** On top of Dependabot's cooldown, which counts from the image's release: time to notice a bad one here. */
const WAIT_MS = 24 * 3600_000;
const DONE = new Set(['success', 'skipped', 'neutral']);

/** The PR's author says who opened it, not who pushed to its branch since. */
const byDependabot = c =>
  c.author?.login === DEPENDABOT && COMMITTERS.has(c.committer?.login) && c.commit?.verification?.verified === true;

/** Whether the PR may be merged now; `why` says what holds it back. */
function verdict({ pr, commits, files, checks, sha, repo, now }) {
  if (!pr) return { merge: false, why: 'no open PR for this branch' };
  if (pr.user?.login !== DEPENDABOT) return { merge: false, why: `PR by ${pr.user?.login}, not Dependabot` };
  if (pr.head?.repo?.full_name !== repo) return { merge: false, why: 'PR from another repository' };
  if (pr.head?.sha !== sha) return { merge: false, why: 'the PR has a newer commit' };
  const others = commits.filter(c => !byDependabot(c));
  if (!commits.length || others.length)
    return { merge: false, why: `commits not signed by Dependabot: ${others.map(c => c.sha)}` };
  const newest = Math.max(...commits.map(c => Date.parse(c.commit.committer?.date)));
  if (!(now - newest >= WAIT_MS)) return { merge: false, why: 'commits younger than a day' };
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

/** The PR of the finished run, or on the schedule every open image PR. */
async function candidates(repo, branch, sha) {
  if (branch) {
    const owner = repo.split('/')[0];
    const [pr] = await api(`pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
    return [{ pr, branch, sha }];
  }
  const open = await api('pulls?state=open&per_page=100');
  return open.filter(p => IMAGE_BRANCH.test(p.head.ref)).map(p => ({ pr: p, branch: p.head.ref, sha: p.head.sha }));
}

/** @returns whether the PR was merged */
async function mergeIfReady(repo, { pr, branch, sha }) {
  const commits = pr ? await api(`pulls/${pr.number}/commits?per_page=100`) : [];
  const files = pr ? (await api(`pulls/${pr.number}/files?per_page=100`)).map(f => f.filename) : [];
  const checks = pr ? (await api(`commits/${sha}/check-runs?per_page=100`)).check_runs : [];
  const v = verdict({ pr, commits, files, checks, sha, repo, now: Date.now() });
  console.log(`${branch}: ${v.why}`);
  if (!v.merge) return false;
  await api(`pulls/${pr.number}/merge`, 'PUT', { merge_method: 'merge', sha });
  console.log(`#${pr.number} merged`);
  return true;
}

async function main() {
  const { GITHUB_REPOSITORY: repo, BRANCH: branch, SHA: sha } = process.env;
  let merged = false;
  // One per run: the next one's checks ran without this merge, and CI on main takes most of the time.
  for (const c of await candidates(repo, branch, sha)) {
    merged = await mergeIfReady(repo, c);
    if (merged) break;
  }
  if (!merged) return;

  const head = (await api('commits/main')).sha;
  console.log(`CI on main ${head}`);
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
