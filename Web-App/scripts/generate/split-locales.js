#!/usr/bin/env node
'use strict';

/**
 * Moves the texts of an area out of every core dictionary public/locales/<lang>.js into
 * public/locales/<area>/<lang>.js. The keys of <area>/de.js define the area, so a new language (fr.js,
 * it.js) or a branch that still has the texts in its core file is split with one run:
 *   node scripts/generate/split-locales.js
 * `--keys <file.json>` ({ area: [keys] }) defines areas from scratch (the first split). An entry keeps its
 * text and the comment lines right above it; idempotent. scripts/checks/check-locale-texts.js then holds the
 * layout (same keys per area in every language, none left in a core file).
 */
const fs = require('node:fs');
const path = require('node:path');
const L = require('./locales');

/** @type {Record<string, string>} */
const NAMES = { admin: 'administration', setup: 'setup', vouchers: 'vouchers' };

/** @param {string} text a core file @param {Set<string>} keys @returns {{ rest: string, moved: string[] }} */
function cut(text, keys) {
  const lines = text.split('\n');
  const rest = [];
  const moved = [];
  for (let i = 0; i < lines.length; i++) {
    const key = /^\s*'([^']+)':/.exec(lines[i] ?? '')?.[1];
    if (!key || !keys.has(key)) {
      rest.push(lines[i]);
      continue;
    }
    // Comment lines directly above belong to the entry.
    const notes = [];
    while (
      rest.length &&
      /^\s*\/\//.test(rest[rest.length - 1] ?? '') &&
      !/^\s*\/\/ [A-Z][\w &/-]*$/.test(rest[rest.length - 1] ?? '')
    )
      notes.unshift(rest.pop());
    let j = i;
    while (j < lines.length - 1 && !(lines[j] ?? '').trimEnd().endsWith(',')) j++;
    moved.push([...notes, ...lines.slice(i, j + 1)].join('\n'));
    i = j;
  }
  // A section heading whose entries all moved stands alone now.
  const tidy = rest.join('\n').replace(/\n\n {2}\/\/ [^\n]*\n(?=\n|\};)/g, '\n');
  return { rest: tidy, moved };
}

/** @param {string} area @param {string} lang @param {string[]} entries */
function areaFile(area, lang, entries) {
  return (
    `// Texts of the ${NAMES[area] ?? area} part in ${lang}: loaded with the part (public/js/main.js), not with the\n` +
    `// page. The keys of ${area}/de.js define the area; scripts/generate/split-locales.js moves them out of ${lang}.js.\n` +
    `export default {\n${entries.join('\n')}\n};\n`
  );
}

/** One read instead of exists-then-read, so nothing can change the file in between. @param {string} file */
function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
}

function main() {
  const at = process.argv.indexOf('--keys');
  /** @type {Record<string, string[]>} */
  const defined =
    at > 0
      ? JSON.parse(fs.readFileSync(path.resolve(process.argv[at + 1] ?? ''), 'utf8'))
      : Object.fromEntries(L.areas().map(a => [a, Object.keys(L.area(a, 'de') ?? {})]));
  for (const lang of L.languages()) {
    const file = path.join(L.DIR, `${lang}.js`);
    let text = fs.readFileSync(file, 'utf8');
    for (const [area, keys] of Object.entries(defined)) {
      const { rest, moved } = cut(text, new Set(keys));
      if (!moved.length) continue;
      text = rest;
      const target = path.join(L.DIR, area, `${lang}.js`);
      const before = readOrNull(target);
      const kept = before
        ? (/export default \{\n([\s\S]*)\n\};/.exec(before)?.[1] ?? '').split(/\n(?= {2}'|\s*\/\/)/)
        : [];
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, areaFile(area, lang, [...kept.filter(Boolean), ...moved]));
      console.log(`[split-locales] ${lang}: ${moved.length} texts → ${area}/${lang}.js`);
    }
    fs.writeFileSync(file, text);
  }
}

if (require.main === module) main();

module.exports = { cut };
