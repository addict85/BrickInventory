#!/usr/bin/env node
'use strict';
/**
 * Proves counter-checks: applies each patch under test-counterchecks/, runs the test it belongs to,
 * expects the tests named in `Red:` to fail and restores the tree. A patch that does not apply, a test
 * that stays green, or one that fails to compile counts as a broken counter-check.
 *
 *   node tools/counterchecks/run.js [--app web|android] [--changed <base>] [--shard <n>/<of>] [--no-baseline] [path…]
 *
 * `Red:` matches the name of a failed test or the message it failed with. A path selects a test file or a patch; --changed takes the tests and patches changed since <base>;
 * nothing selects every patch. --shard takes every <of>th test with all its patches. Web runs need what `npm test` needs (TEST_DATABASE_URL, Chrome);
 * Android runs Gradle in Android-App/.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, WEB_TEST, ANDROID_TEST, isTestFile, git, allPatches, parsePatch } = require('./lib');

const args = process.argv.slice(2);
const option = (/** @type {string} */ name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const app = option('--app');
const changedSince = option('--changed');
const shard = option('--shard');
const baseline = !args.includes('--no-baseline');
const valued = new Set(['--app', '--changed', '--shard']);
const selection = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));

/** Which patches to run. */
function selected() {
  let patches = allPatches();
  if (app === 'web') patches = patches.filter(p => WEB_TEST.test(p.test));
  if (app === 'android') patches = patches.filter(p => ANDROID_TEST.test(p.test));
  if (changedSince) {
    const changed = git('diff', '--name-only', '--diff-filter=AMR', `${changedSince}...HEAD`).split('\n');
    const tests = new Set(changed.filter(isTestFile));
    const files = new Set(changed);
    patches = patches.filter(p => tests.has(p.test) || files.has(p.file));
  }
  if (selection.length) {
    const wanted = selection.map(s => path.relative(ROOT, path.resolve(s)).split(path.sep).join('/'));
    patches = patches.filter(p => wanted.some(w => p.test === w || p.file === w || p.file.startsWith(`${w}/`)));
  }
  if (shard) {
    const [n = 0, of = 0] = shard.split('/').map(Number);
    if (!(n >= 1 && n <= of)) throw new Error(`--shard ${shard}: expected <n>/<of>`);
    // By test, so that its run without a patch counts once; every <of>th, so that a slow module is spread.
    const tests = [...new Set(patches.map(p => p.test))];
    patches = patches.filter(p => tests.indexOf(p.test) % of === n - 1);
  }
  return patches;
}

/**
 * Runs one test file and reports which tests failed; `ran` is false when no test ran at all (compile
 * error, a build that broke before the first test), which a counter-check must not count as red.
 * @param {string} test
 * @returns {{ ran: boolean, failed: string[], log: string }}
 */
function runTest(test) {
  if (WEB_TEST.test(test)) {
    const r = spawnSync(process.execPath, ['scripts/test-run.js', test.replace(/^Web-App\//, '')], {
      cwd: path.join(ROOT, 'Web-App'),
      encoding: 'utf8',
      maxBuffer: 256 << 20,
    });
    const log = `${r.stdout}\n${r.stderr}`;
    // TAP: each test and, on a crash, the file itself is an entry; a file entry is no test that ran. A
    // failure is its name and the YAML block below it (the assertion's message). The indent is taken whole, or
    // a nested subtest would pass for a line of its parent's block.
    const entries = [...log.matchAll(/^[ \t]*(not )?ok \d+ - (.+)\n((?:[ \t]+(?![ \t])(?!(?:not )?ok \d).*\n)*)/gm)].filter(
      m => !/\.test\.(js|ts)$/.test((m[2] ?? '').trim()),
    );
    const failed = entries.filter(m => m[1]).map(m => `${(m[2] ?? '').trim()}\n${m[3] ?? ''}`);
    const ran = entries.length > 0;
    return { ran, failed, log };
  }
  const m = /^Android-App\/((?:build-logic\/)?[^/]+)\/src\/test\/(?:java|kotlin)\/(.+)\.kt$/.exec(test);
  if (!m) throw new Error(`not an Android unit test: ${test}`);
  const [, module = '', classPath = ''] = m;
  const fqcn = classPath.split('/').join('.');
  // build-logic is an included build: its modules are plain Kotlin, addressed as :build-logic:<module>.
  const script = fs.readFileSync(path.join(ROOT, 'Android-App', module, 'build.gradle.kts'), 'utf8');
  const jvm = module.startsWith('build-logic/') || /brickinventory\.jvm\.library|kotlin\.jvm/.test(script);
  const task = jvm ? 'test' : 'testDebugUnitTest';
  const results = path.join(ROOT, 'Android-App', module, 'build', 'test-results', task);
  const report = path.join(results, `TEST-${fqcn}.xml`);
  fs.rmSync(report, { force: true });
  const r = spawnSync('./gradlew', ['--console=plain', `:${module.replace('/', ':')}:${task}`, '--tests', fqcn], {
    cwd: path.join(ROOT, 'Android-App'),
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  });
  const log = `${r.stdout}\n${r.stderr}`;
  if (!fs.existsSync(report)) return { ran: false, failed: [], log };
  const xml = fs.readFileSync(report, 'utf8');
  // A failure is the test's name and the assertion's message: a table test names its row there.
  const failed = [...xml.matchAll(/<testcase name="([^"]+)"[^>]*>\s*<(failure|error)\b([^>]*)>([\s\S]*?)<\/\2>/g)].map(c =>
    unescapeXml(`${c[1] ?? ''}\n${c[3] ?? ''}\n${(c[4] ?? '').slice(0, 2000)}`),
  );
  return { ran: true, failed, log };
}

const unescapeXml = (/** @type {string} */ s) =>
  s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The tree must not carry own changes in the files a patch touches: reverting would mix them up. */
function untouched(/** @type {string[]} */ files) {
  return git('status', '--porcelain', '--', ...files).trim() === '';
}

function main() {
  const patches = selected();
  if (!patches.length) {
    console.log('No counter-check patches selected.');
    return;
  }
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'counterchecks-'));
  /** @type {Map<string, boolean>} */
  const green = new Map();
  /** Why a test was not green without a patch. @type {Map<string, string>} */
  const why = new Map();
  const problems = [];
  let proven = 0;
  for (const p of patches) {
    const text = fs.readFileSync(path.join(ROOT, p.file), 'utf8');
    const { red, touched } = parsePatch(text);
    const label = `${p.test} ${p.letter}`;
    if (!red.length) {
      problems.push(`${label}: the patch names no test under "Red:"`);
      continue;
    }
    if (!untouched(touched)) {
      problems.push(`${label}: own changes in ${touched.join(', ')}; commit or set them aside first`);
      continue;
    }
    if (baseline && !green.has(p.test)) {
      const b = runTest(p.test);
      green.set(p.test, b.ran && b.failed.length === 0);
      why.set(p.test, b.ran ? b.failed.map(f => f.slice(0, 600)).join('\n  ') : `no test ran:\n${b.log.trim().slice(-1500)}`);
      if (!green.get(p.test)) fs.writeFileSync(path.join(logDir, `${p.test.replace(/\//g, '_')}.baseline.log`), b.log);
    }
    if (baseline && !green.get(p.test)) {
      problems.push(`${label}: the test is red without the patch; nothing to prove — ${why.get(p.test)}`);
      continue;
    }
    const check = spawnSync('git', ['apply', '--check', p.file], { cwd: ROOT, encoding: 'utf8' });
    if (check.status !== 0) {
      problems.push(`${label}: the patch no longer applies (${check.stderr.trim().split('\n')[0]})`);
      continue;
    }
    git('apply', p.file);
    let result;
    try {
      result = runTest(p.test);
    } finally {
      git('apply', '-R', p.file);
    }
    const log = path.join(logDir, `${p.test.replace(/\//g, '_')}.${p.letter}.log`);
    fs.writeFileSync(log, result.log);
    const missing = red.filter(name => !result.failed.some(f => f.includes(name)));
    if (!result.ran) problems.push(`${label}: no test ran with the patch (compile error?) — log ${log}`);
    else if (missing.length) problems.push(`${label}: stayed green: ${missing.map(n => `“${n}”`).join(', ')} — log ${log}`);
    else {
      proven++;
      console.log(`red as expected: ${label}`);
    }
  }
  console.log(`${proven} of ${patches.length} counter-checks proven red.`);
  if (problems.length) {
    console.error(`Counter-checks not proven (${problems.length}):\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
}

main();
