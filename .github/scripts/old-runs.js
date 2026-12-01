#!/usr/bin/env node
'use strict';

/**
 * Deletes finished Actions runs before a new one starts, so the run list shows the current
 * state instead of thousands of old attempts. Call: GH_TOKEN=… GITHUB_REPOSITORY=owner/repo
 * node .github/scripts/old-runs.js [limit]
 */

/**
 * Runs to delete: every finished run except the newest per workflow, branch and event. The newest
 * stays because the release chain reads its artifacts (a tag's green build, the signed APK)
 * and a re-release by hand looks up the tag's last build. A skipped run never counts as the
 * newest: every build on main starts an Android-Release that skips, and it would push the
 * real release run out. Push and pull-request runs of one branch are kept apart, so a green
 * PR run cannot hide a red push run. A release also reads the security run of the tagged
 * commit, which ran on main and is no longer main's newest once main moves on; so for every
 * commit that has a tag build, the newest run of each workflow on that commit stays too.
 * Beyond that, every finished run older than seven days goes, kept or not: the owner wants a short
 * list, and a release is signed the day its tag is set. Running or waiting runs are never touched,
 * and neither are the runs of the release and security workflows (KEPT_WORKFLOWS).
 * @param {{ id: number, workflow_id: number, path?: string, head_branch: string | null, head_sha: string, event: string, status: string, conclusion: string | null, created_at: string }[]} runs
 * @param {number} now milliseconds since the epoch
 * @returns {number[]}
 */
function deletable(runs, now = Date.now()) {
  const released = new Set(runs.filter(r => r.head_branch?.startsWith('android-v')).map(r => r.head_sha));
  const newest = new Map();
  const remember = (key, r) => {
    const kept = newest.get(key);
    if (!kept || r.created_at > kept.created_at || (r.created_at === kept.created_at && r.id > kept.id))
      newest.set(key, r);
  };
  for (const r of runs) {
    if (r.status !== 'completed' || r.conclusion === 'skipped') continue;
    remember(`${r.workflow_id}\u0000${r.head_branch ?? ''}\u0000${r.event}`, r);
    if (released.has(r.head_sha)) remember(`${r.workflow_id}\u0000sha\u0000${r.head_sha}`, r);
  }
  const keep = new Set([...newest.values()].map(r => r.id));
  const tooOld = r => now - Date.parse(r.created_at) > MAX_AGE_MS;
  return runs
    .filter(r => r.status === 'completed' && !kept(r) && (!keep.has(r.id) || tooOld(r)))
    .map(r => r.id);
}

/** Their logs show what was built, signed and published and what the scans found: after an
 * incident they are the evidence, months later. Few runs, so they are never deleted. */
const KEPT_WORKFLOWS = new Set([
  'android-release.yml',
  'android-signing.yml',
  'android-tag.yml',
  'android-attestation.yml',
  'docker-publish.yml',
  'security.yml',
]);
// `path` is ".github/workflows/<file>", for a dynamic workflow followed by "@<ref>".
const kept = r =>
  KEPT_WORKFLOWS.has(
    String(r.path ?? '')
      .split('@')[0]
      .split('/')
      .pop(),
  );

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
  const ids = deletable(runs).slice(0, limit);
  for (const id of ids) await api(`actions/runs/${id}`, 'DELETE');
  console.log(`${ids.length} old runs removed, ${runs.length - ids.length} kept.`);
}

if (require.main === module)
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });

module.exports = { deletable };
