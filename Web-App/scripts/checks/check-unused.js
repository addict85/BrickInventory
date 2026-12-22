#!/usr/bin/env node
'use strict';

/**
 * Fails on files nothing loads and on exports nothing imports (knip, knip.json). Tests and tools load
 * the built server modules by path (`_req('src/x.js')`, `require(…/dist/…)`), which knip cannot follow;
 * there an export whose name a test or a script spells counts as used. In public/js that name match
 * would protect every handler a browser test clicks by name, so an export only a test reads says so
 * with `@internal` in its JSDoc, which knip skips. Part of `npm run deps`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const KNIP = path.join(ROOT, 'node_modules', 'knip', 'bin', 'knip.js');

/** @param {string} file @param {Set<string>} names */
function addNames(file, names) {
  if (!/\.(c?js|mjs)$/.test(file)) return;
  for (const w of fs.readFileSync(file, 'utf8').match(/[A-Za-z_$][\w$]*/g) ?? []) names.add(w);
}

/** Every identifier spelled in tests and scripts. */
function namesOutside() {
  const names = new Set();
  const walk = (/** @type {string} */ dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (!e.isDirectory()) addNames(p, names);
      else if (e.name !== 'fixtures' && e.name !== 'node_modules') walk(p);
    }
  };
  for (const dir of ['test', 'scripts']) walk(path.join(ROOT, dir));
  return names;
}

/** Adds the names one file binds: a listed name, or every export of a module bound whole (`bindAll(k, m)`).
 * @param {string} file @param {string} source @param {Set<string>} names */
function collectBound(file, source, names) {
  for (const call of source.match(/bindAll(?:WithContract)?\([^)]*\)/g) ?? []) {
    const listed = call.match(/'([A-Za-z_$][\w$]*)'/g);
    if (listed) {
      for (const m of listed) names.add(m.slice(1, -1));
      continue;
    }
    const ns = /,\s*([A-Za-z_$][\w$]*)\s*\)$/.exec(call)?.[1];
    const from = ns && new RegExp(`import \\* as ${ns} from '([^']+)'`).exec(source)?.[1];
    if (!from) continue;
    const base = path.resolve(path.dirname(file), from);
    const target = [`${base}.ts`, path.join(base, 'index.ts')].find(f => fs.existsSync(f));
    const text = target ? fs.readFileSync(target, 'utf8') : '';
    for (const m of text.matchAll(/export (?:async )?(?:function|const) ([A-Za-z_$][\w$]*)/g)) names.add(m[1] ?? '');
  }
}

/** Names a facade binds as a list (`bindAll(k, m, ['a', 'b'])`): knip sees the namespace, not the member. */
function boundNames() {
  const names = new Set();
  const walk = (/** @type {string} */ dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) collectBound(p, fs.readFileSync(p, 'utf8'), names);
    }
  };
  walk(path.join(ROOT, 'src'));
  return names;
}

const run = spawnSync(process.execPath, [KNIP, '--no-progress', '--reporter', 'json'], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (run.error || !run.stdout.trim()) {
  process.stderr.write(`[check-unused] knip did not run: ${run.error?.message ?? run.stderr}\n`);
  process.exit(2);
}
const outside = new Set([...namesOutside(), ...boundNames()]);
const findings = [];
for (const issue of JSON.parse(run.stdout).issues) {
  if (issue.files?.length) findings.push(`${issue.file}: no module loads this file`);
  for (const kind of ['exports', 'types', 'nsExports', 'nsTypes']) {
    for (const e of issue[kind] ?? []) {
      if (issue.file.startsWith('public/') || !outside.has(e.name))
        findings.push(`${issue.file}:${e.line}: ${e.name} is exported but nowhere imported`);
    }
  }
}
if (findings.length) {
  process.stderr.write(`${findings.join('\n')}\n\n${findings.length} unused (remove the export or the code)\n`);
  process.exit(1);
}
process.stdout.write('✔ no unused files or exports\n');
