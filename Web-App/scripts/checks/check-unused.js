#!/usr/bin/env node
'use strict';

/**
 * Fails on files nothing loads and on exports no product code imports (knip, knip.json). An export only a
 * test or a script reads says so with `@internal` in its doc comment, which knip skips; this check reports
 * the mark again once neither reads the name, so it cannot hide dead code. Services reach their callers
 * through `bindAll(k, module, […])`, which knip sees as the module and not its members: those are
 * resolved here per file, not by name alone. Part of `npm run deps`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const KNIP = path.join(ROOT, 'node_modules', 'knip', 'bin', 'knip.js');
/** Exports nobody imports by name, each with the reason the import cannot be seen. */
const EXCEPTIONS = new Map([
  ['src/jobQueue/jobs.ts#JobPayloads', 'every area adds its kinds to it (declare module), which needs the export'],
]);
const PRODUCT = ['src', 'routes', 'jobs', 'db', 'clients', 'startup', 'server.ts'];

/** @param {string} target @param {RegExp} kind @returns {string[]} */
function filesIn(target, kind) {
  if (fs.statSync(target).isFile()) return kind.test(target) ? [target] : [];
  return fs
    .readdirSync(target, { withFileTypes: true })
    .filter(e => e.name !== 'fixtures' && e.name !== 'node_modules')
    .flatMap(e => filesIn(path.join(target, e.name), kind));
}

/** @param {string} from file of the import @param {string} spec @returns {string | undefined} */
function moduleFile(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  return [`${base}.ts`, path.join(base, 'index.ts')].find(f => fs.existsSync(f));
}

/** @type {Map<string, string>} */
const sources = new Map();
for (const p of PRODUCT)
  for (const f of filesIn(path.join(ROOT, p), /\.ts$/)) sources.set(f, fs.readFileSync(f, 'utf8'));

/** The module behind a namespace: imported here, or through an index.ts that names it (`export * as`).
 * @param {string} file @param {string} ns @returns {string | undefined} */
function namespaceFile(file, ns) {
  const text = sources.get(file) ?? '';
  const direct = new RegExp(`(?:import|export) \\* as ${ns} from '([^']+)'`).exec(text)?.[1];
  if (direct) return moduleFile(file, direct);
  const named = new RegExp(`import \\{[^}]*\\b${ns}\\b[^}]*\\} from '([^']+)'`).exec(text)?.[1];
  const index = named && moduleFile(file, named);
  return index && index !== file ? namespaceFile(index, ns) : undefined;
}

/** Inner names of a re-export list that carry the asked name outwards.
 * @param {string} list `a, b as c` @param {string | null} name null: all @returns {string[]} */
function innerNames(list, name) {
  return list
    .split(',')
    .map(part =>
      part
        .trim()
        .replace(/^type /, '')
        .split(' as '),
    )
    .filter(([inner, outer = inner]) => inner && (name === null || outer === name))
    .map(([inner]) => inner ?? '');
}

/** Marks a name of a module as bound, and follows the re-exports of an index.ts to where it is written.
 * @param {string} file @param {string | null} name null: every export @param {Set<string>} bound */
function mark(file, name, bound) {
  const key = `${file}#${name ?? '*'}`;
  if (bound.has(key)) return;
  bound.add(key);
  for (const m of (sources.get(file) ?? '').matchAll(/export (?:\*|\{([^}]*)\}) from '([^']+)'/g)) {
    const next = moduleFile(file, m[2] ?? '');
    const names = m[1] === undefined ? [name] : innerNames(m[1], name);
    if (next) for (const n of names) mark(next, n, bound);
  }
}

/** `file#name` of everything a facade or a context binds; `file#*` for a module bound whole. */
function boundMembers() {
  /** @type {Set<string>} */
  const bound = new Set();
  const calls = /bind\w*\(\s*(?:[\w.]+,\s*){1,2}(\w+)(?:,\s*\[([^\]]*)\])?,?\s*\)/g;
  for (const [file, text] of sources)
    for (const [, ns = '', list] of text.matchAll(calls)) {
      const target = namespaceFile(file, ns);
      const names = list === undefined ? [null] : (list.match(/\w+/g) ?? []);
      if (target) for (const n of names) mark(target, n, bound);
    }
  return bound;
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

const bound = boundMembers();
const findings = [];
for (const issue of JSON.parse(run.stdout).issues) {
  if (issue.files?.length) findings.push(`${issue.file}: no module loads this file`);
  const file = path.join(ROOT, issue.file);
  for (const kind of ['exports', 'types', 'nsExports', 'nsTypes'])
    for (const e of issue[kind] ?? [])
      if (!bound.has(`${file}#${e.name}`) && !bound.has(`${file}#*`) && !EXCEPTIONS.has(`${issue.file}#${e.name}`))
        findings.push(`${issue.file}:${e.line}: ${e.name} is exported but no product code imports it`);
}

const outside = new Set(
  ['test', 'scripts'].flatMap(d =>
    filesIn(path.join(ROOT, d), /\.(c?js|mjs)$/).flatMap(f => fs.readFileSync(f, 'utf8').match(/[\w$]+/g) ?? []),
  ),
);
const ui = filesIn(path.join(ROOT, 'public', 'js'), /(?<!\.bundle)\.js$/).map(
  f => /** @type {const} */ ([f, fs.readFileSync(f, 'utf8')]),
);
for (const [file, text] of [...sources, ...ui])
  for (const m of text.matchAll(/@internal(?:(?!\*\/)[\s\S])*\*\/\s*export (?:async )?(?:\w+\*?) (\w+)/g))
    if (!outside.has(m[1] ?? ''))
      findings.push(`${path.relative(ROOT, file)}: ${m[1]} is @internal but nothing reads it`);

if (findings.length) {
  process.stderr.write(
    `${findings.join('\n')}\n\n${findings.length} unused (remove the export or the code; @internal if a test needs it)\n`,
  );
  process.exit(1);
}
process.stdout.write('✔ no unused files or exports\n');
