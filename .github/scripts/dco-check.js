#!/usr/bin/env node
// Developer Certificate of Origin (CONTRIBUTING.md): every commit of a fork's pull request carries a
// `Signed-off-by:` line with its author's address. Bots that cannot sign (Dependabot, the Actions
// token) are let through; merge commits only join signed commits. Reads git only, no token.
// Call: node .github/scripts/dco-check.js <base-sha> <head-sha>
'use strict';
const { execFileSync } = require('node:child_process');

const [base, head] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(base ?? '') || !/^[0-9a-f]{40}$/.test(head ?? '')) {
  console.error('usage: dco-check.js <base-sha> <head-sha>');
  process.exit(2);
}

const BOTS = /^(dependabot\[bot\]|github-actions\[bot\]|renovate\[bot\])$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// One record per commit: sha, author name, author address, body; NUL and RS cannot occur in a message.
const records = git('log', '--no-merges', '--format=%H%x00%an%x00%ae%x00%B%x1e', `${base}..${head}`)
  .split('\x1e')
  .map(r => r.replace(/^\n/, ''))
  .filter(Boolean);

const failures = [];
for (const r of records) {
  const [sha, name, email, body = ''] = r.split('\x00');
  if (BOTS.test(name)) continue;
  const signers = [...body.matchAll(/^Signed-off-by: .+ <([^>]+)>\s*$/gim)].map(m => m[1].toLowerCase());
  if (!signers.includes(email.toLowerCase())) failures.push(`${sha.slice(0, 10)} ${name} <${email}>`);
}

for (const f of failures)
  console.error(`::error::commit ${f} has no "Signed-off-by:" line with its author's address`);
if (failures.length) {
  console.error('Sign off with `git commit -s` (amend: `git rebase --signoff <base>`), see CONTRIBUTING.md.');
  process.exit(1);
}
console.log(`[dco] ${records.length} commit(s) signed off`);
