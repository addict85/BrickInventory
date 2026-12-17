#!/usr/bin/env node
'use strict';

/**
 * scripts/checks/rules.json is the one overview of the custom rules (rule → tool → counter-check) as data. It
 * only helps while it is complete: every Grit rule and every check script needs an entry, every entry
 * must name a file that exists, and docs/checks.md must name it too. `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** @param {{ rules: { file: string, rule: string, tool: string, counter_check: string }[] }} overview
 * @param {string[]} files the rule files on disk, relative to Web-App @returns {string[]} */
function rulesProblems(overview, files) {
  const listed = new Set(overview.rules.map(r => r.file));
  return [
    ...files.filter(f => !listed.has(f)).map(f => `${f} has no entry in scripts/checks/rules.json`),
    ...overview.rules
      .filter(r => !fs.existsSync(path.join(ROOT, r.file)))
      .map(r => `scripts/checks/rules.json names ${r.file}, which does not exist`),
    ...overview.rules
      .filter(r => !r.rule || !r.tool || !r.counter_check)
      .map(r => `scripts/checks/rules.json: ${r.file} lacks rule, tool or counter_check`),
  ];
}

{
  const files = [
    ...fs
      .readdirSync(path.join(ROOT, 'biome'))
      .filter(f => f.endsWith('.grit'))
      .map(f => `biome/${f}`),
    ...fs
      .readdirSync(path.join(ROOT, 'scripts', 'checks'))
      .filter(f => /^check-.*\.js$/.test(f) && f !== 'check-rules.js')
      .map(f => `scripts/checks/${f}`),
    ...fs
      .readdirSync(path.join(ROOT, 'scripts', 'generate'))
      .filter(f => /^contract-(naming|opaque)\.js$/.test(f))
      .map(f => `scripts/generate/${f}`),
  ];
  /** @type {{ rules: { file: string, rule: string, tool: string, counter_check: string }[] }} */
  const overview = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'checks', 'rules.json'), 'utf8'));
  // docs/checks.md is the readable table of the same rules; a rule missing there is a rule nobody looks up.
  const page = fs.readFileSync(path.join(ROOT, 'docs', 'checks.md'), 'utf8');
  const problems = [
    ...rulesProblems(overview, files),
    ...overview.rules.filter(r => !page.includes(`\`${r.file}\``)).map(r => `docs/checks.md lacks ${r.file}`),
  ];
  if (problems.length) {
    console.error(`[rules] ${problems.join('\n[rules] ')}`);
    process.exit(1);
  }
  console.log('[rules] every custom rule is in scripts/checks/rules.json');
}
