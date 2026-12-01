/**
 * The GitHub workflows as parsed YAML and their step scripts as files: tests assert the structure
 * (jobs, permissions, steps, inputs) instead of matching text, and run the scripts in
 * .github/scripts with stand-ins instead of cutting run blocks out of the YAML.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');

const ROOT = path.join(__dirname, '..', '..', '..');
const GITHUB = path.join(ROOT, '.github');
const WORKFLOWS = path.join(GITHUB, 'workflows');
const SCRIPTS = path.join(GITHUB, 'scripts');

/** @returns {string[]} the workflow file names */
const workflowFiles = () => fs.readdirSync(WORKFLOWS).filter(f => /\.ya?ml$/.test(f));

/** @returns {string[]} the composite actions' action.yml paths, relative to .github */
const actionFiles = () => fs.readdirSync(path.join(GITHUB, 'actions')).map(d => path.join('actions', d, 'action.yml'));

/** @param {string} file a name in .github/workflows, or a path relative to .github */
function workflow(file) {
  const full = fs.existsSync(path.join(WORKFLOWS, file)) ? path.join(WORKFLOWS, file) : path.join(GITHUB, file);
  return YAML.parse(fs.readFileSync(full, 'utf8'));
}

/** The trigger map; YAML 1.1 readers turned `on` into true, this one keeps it. */
const triggers = wf => wf.on;

/** @returns {any} the job `id` of a workflow */
function job(file, id) {
  const j = workflow(file).jobs?.[id];
  assert.ok(j, `job ${id} is missing in ${file}`);
  return j;
}

/** A step by name or id. */
function step(j, nameOrId) {
  const s = (j.steps ?? []).find(x => x.name === nameOrId || x.id === nameOrId);
  assert.ok(s, `step “${nameOrId}” not found`);
  return s;
}

/** Index of a step by name or id (−1 if missing), for order checks. */
const stepIndex = (j, nameOrId) => (j.steps ?? []).findIndex(x => x.name === nameOrId || x.id === nameOrId);

/** Every `uses:` of a workflow or action file: [file, job, uses]. */
function usesOf(file) {
  const wf = workflow(file);
  const steps = wf.jobs
    ? Object.entries(wf.jobs).flatMap(([id, j]) => [
        ...(j.uses ? [[id, j.uses]] : []),
        ...(j.steps ?? []).filter(s => s.uses).map(s => [id, s.uses]),
      ])
    : (wf.runs?.steps ?? []).filter(s => s.uses).map(s => ['(action)', s.uses]);
  return steps.map(([id, uses]) => [file, id, uses]);
}

/** The scripts a step's `run` calls (`bash …/.github/scripts/x.sh`), as paths relative to .github/scripts. */
function scriptsOf(s) {
  return [...String(s.run ?? '').matchAll(/\.github\/scripts\/([\w/.-]+\.sh)/g)].map(m => m[1]);
}

/** The text of a script in .github/scripts. */
const scriptText = rel => fs.readFileSync(path.join(SCRIPTS, rel), 'utf8');

/** A scratch folder removed after the test. */
function scratch(t, prefix = 'ci-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * Runs a script of .github/scripts in bash. `bin` holds stand-ins put first in PATH;
 * GITHUB_OUTPUT and GITHUB_STEP_SUMMARY point into a scratch folder and come back parsed.
 * @param {any} t
 * @param {string} rel
 * @param {{ cwd?: string, env?: Record<string, string>, args?: string[], bin?: string }} [options]
 */
function runScript(t, rel, { cwd, env = {}, args = [], bin } = {}) {
  const dir = scratch(t, 'ci-run-');
  const output = path.join(dir, 'output');
  const summary = path.join(dir, 'summary');
  fs.writeFileSync(output, '');
  const r = spawnSync('bash', [path.join(SCRIPTS, rel), ...args], {
    cwd: cwd ?? dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: bin ? `${bin}:${process.env.PATH}` : process.env.PATH,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      RUNNER_TEMP: dir,
      ...env,
    },
  });
  const out = Object.fromEntries(
    fs
      .readFileSync(output, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(z => [z.slice(0, z.indexOf('=')), z.slice(z.indexOf('=') + 1)]),
  );
  const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    log: r.stdout + r.stderr,
    out,
    summary: read(summary),
    dir,
  };
}

/** A folder with executable stand-ins: { name: bash body }. */
function fakeBin(t, scripts) {
  const bin = scratch(t, 'ci-bin-');
  for (const [name, body] of Object.entries(scripts))
    fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return bin;
}

/**
 * A `gh` stand-in that answers by substring of its arguments: { pattern: output }. Unknown calls
 * exit 9, so a script asking something unforeseen fails loudly.
 */
function ghAnswering(t, answers) {
  const rules = Object.entries(answers)
    .map(([pattern, out]) => `  *'${pattern}'*) printf '%s' '${String(out).replace(/'/g, `'\\''`)}' ;;`)
    .join('\n');
  return fakeBin(t, { gh: `case "$*" in\n${rules}\n  *) echo "unknown: $*" >&2; exit 9 ;;\nesac` });
}

module.exports = {
  ROOT,
  GITHUB,
  WORKFLOWS,
  SCRIPTS,
  workflowFiles,
  actionFiles,
  workflow,
  triggers,
  job,
  step,
  stepIndex,
  usesOf,
  scriptsOf,
  scriptText,
  scratch,
  runScript,
  fakeBin,
  ghAnswering,
};
