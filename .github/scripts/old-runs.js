#!/usr/bin/env node
'use strict';

/**
 * Deletes finished Actions runs before a new one starts, so the run list shows the current
 * state instead of thousands of old attempts. Call: GH_TOKEN=… GITHUB_REPOSITORY=owner/repo
 * node .github/scripts/old-runs.js [limit]
 */

/**
 * Runs to delete: per workflow only the newest successful run stays, the owner wants a short list.
 * The newest successful run on main stays as well: a Docker publish by hand needs main's green CI
 * run, and a run on another branch must not push it out. A failed or cancelled run stays one day, so
 * its log can still be read (a job past its time limit ends as cancelled); skipped runs go at once,
 * whatever workflow (every Android build starts a release run that skips). The newest successful build of an android-v… tag, and each
 * workflow's newest successful run on that tag's commit (the release reads its security run),
 * stay seven days. Running or waiting runs are never touched, and neither are the real runs of
 * the release and publish workflows (KEPT_WORKFLOWS). The newest successful run of each workflow
 * on an open pull request's head stays too: main's rule reads the required checks from those runs.
 * A pull request's finished runs stay 90 days, so anyone can still see what was checked before a merge;
 * GitHub deletes their logs after that anyway. Cancelled ones were replaced by a newer run.
 * @param {{ id: number, workflow_id: number, path?: string, head_branch: string | null, head_sha: string, event: string, status: string, conclusion: string | null, created_at: string }[]} runs
 * @param {number} now milliseconds since the epoch
 * @param {Set<string>} openHeads head commits of the open pull requests
 * @returns {number[]}
 */
function deletable(runs, now = Date.now(), openHeads = new Set()) {
  const tagged = new Set(runs.filter(r => r.head_branch?.startsWith('android-v')).map(r => r.head_sha));
  const newest = new Map();
  const remember = (key, r) => {
    const held = newest.get(key);
    if (!held || r.created_at > held.created_at || (r.created_at === held.created_at && r.id > held.id))
      newest.set(key, r);
  };
  for (const r of runs) {
    if (r.status !== 'completed' || r.conclusion !== 'success') continue;
    remember(`latest\u0000${r.workflow_id}`, r);
    if (r.head_branch === 'main') remember(`latest\u0000${r.workflow_id}\u0000main`, r);
    if (r.head_branch?.startsWith('android-v')) remember(`tag\u0000${r.workflow_id}\u0000${r.head_branch}`, r);
    if (tagged.has(r.head_sha) && !r.head_branch?.startsWith('android-v')) remember(`tag\u0000${r.workflow_id}\u0000${r.head_sha}`, r);
    if (openHeads.has(r.head_sha)) remember(`latest\u0000${r.workflow_id}\u0000${r.head_sha}\u0000${r.event}`, r);
  }
  const held = prefix => new Set([...newest].filter(([k]) => k.startsWith(prefix)).map(([, r]) => r.id));
  const latest = held('latest\u0000');
  const tagRun = held('tag\u0000');
  const age = r => now - Date.parse(r.created_at);
  const noise = r => r.conclusion === 'skipped';
  const stays = r =>
    !noise(r) &&
    (kept(r) ||
      latest.has(r.id) ||
      (r.event === 'pull_request' && r.conclusion !== 'cancelled' && age(r) <= PR_MAX_AGE_MS) ||
      (tagRun.has(r.id) && age(r) <= TAG_MAX_AGE_MS) ||
      (r.conclusion !== 'success' && age(r) <= FAILED_MAX_AGE_MS));
  return runs.filter(r => r.status === 'completed' && !stays(r)).map(r => r.id);
}

/** Their logs show what was built, signed and published: after an incident they are the evidence,
 * months later. Few real runs, so those are never deleted (their skipped ones are). */
const KEPT_WORKFLOWS = new Set([
  'android-release.yml',
  'android-signing.yml',
  'android-tag.yml',
  'android-attestation.yml',
  'docker-publish.yml',
]);
// `path` is ".github/workflows/<file>", for a dynamic workflow followed by "@<ref>".
const kept = r =>
  KEPT_WORKFLOWS.has(
    String(r.path ?? '')
      .split('@')[0]
      .split('/')
      .pop(),
  );

const FAILED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const TAG_MAX_AGE_MS = 7 * FAILED_MAX_AGE_MS;
const PR_MAX_AGE_MS = 90 * FAILED_MAX_AGE_MS;

async function api(path, method = 'GET') {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 || res.status === 404 ? null : res.json();
}

async function main() {
  // GITHUB_TOKEN allows 1000 calls an hour; a cap keeps a large backlog from using them all.
  const limit = Number(process.argv[2] ?? 300);
  const runs = [];
  for (let page = 1; ; page++) {
    const { workflow_runs: batch } = await api(`actions/runs?per_page=100&page=${page}`);
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  const open = await api('pulls?state=open&per_page=100');
  const ids = deletable(runs, Date.now(), new Set(open.map(p => p.head.sha))).slice(0, limit);
  for (const id of ids) await api(`actions/runs/${id}`, 'DELETE');
  console.log(`${ids.length} old runs removed, ${runs.length - ids.length} kept.`);
}

if (require.main === module)
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });

module.exports = { deletable };
