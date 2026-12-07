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
 * run, and a run on another branch must not push it out.
 * A failed or cancelled run stays one day, so its log can still be read. The newest successful
 * build of an android-v… tag stays seven days: the release waits for an approval and then reads
 * that build's APK. Running or waiting runs are never touched, and neither are the runs of the
 * release and security workflows (KEPT_WORKFLOWS).
 * @param {{ id: number, workflow_id: number, path?: string, head_branch: string | null, head_sha: string, event: string, status: string, conclusion: string | null, created_at: string }[]} runs
 * @param {number} now milliseconds since the epoch
 * @returns {number[]}
 */
function deletable(runs, now = Date.now()) {
  const newest = new Map();
  const remember = (key, r) => {
    const held = newest.get(key);
    if (!held || r.created_at > held.created_at || (r.created_at === held.created_at && r.id > held.id))
      newest.set(key, r);
  };
  for (const r of runs) {
    if (r.status !== 'completed' || r.conclusion !== 'success') continue;
    remember(String(r.workflow_id), r);
    if (r.head_branch === 'main') remember(`${r.workflow_id}\u0001main`, r);
    if (r.head_branch?.startsWith('android-v')) remember(`${r.workflow_id}\u0000${r.head_branch}`, r);
  }
  const latest = new Set([...newest.entries()].filter(([k]) => !k.includes('\u0000')).map(([, r]) => r.id));
  // latest includes the \u0001main keys: those never expire either.
  const tagBuild = new Set([...newest.entries()].filter(([k]) => k.includes('\u0000')).map(([, r]) => r.id));
  const age = r => now - Date.parse(r.created_at);
  const stays = r =>
    latest.has(r.id) ||
    (tagBuild.has(r.id) && age(r) <= TAG_MAX_AGE_MS) ||
    (r.conclusion !== 'success' && r.conclusion !== 'skipped' && age(r) <= FAILED_MAX_AGE_MS);
  return runs.filter(r => r.status === 'completed' && !kept(r) && !stays(r)).map(r => r.id);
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

const FAILED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const TAG_MAX_AGE_MS = 7 * FAILED_MAX_AGE_MS;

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
