#!/usr/bin/env node
'use strict';
// Prints the section `## [VERSION]` of a CHANGELOG in the Keep a Changelog form, without its heading,
// up to the next `## [` heading or the link references. Exit 1 if the section is missing or empty:
// a release without notes would hide what changed.
//   node changelog-section.js 1.2.0 Web-App/CHANGELOG.md
const fs = require('node:fs');

/** @param {string} text @param {string} version @returns {string | null} */
function section(text, version) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => l.startsWith(`## [${version}]`));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(l => l.startsWith('## [') || /^\[[^\]]+\]:\s/.test(l));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  return body || null;
}

module.exports = { section };

if (require.main === module) {
  const [version = '', file = ''] = process.argv.slice(2);
  const body = section(fs.readFileSync(file, 'utf8'), version);
  if (!body) {
    console.error(`${file}: no section “## [${version}]” with content`);
    process.exit(1);
  }
  process.stdout.write(`${body}\n`);
}
