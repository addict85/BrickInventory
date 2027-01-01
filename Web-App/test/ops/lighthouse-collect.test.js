'use strict';

/**
 * The phone of the mobile Lighthouse check is as fast on every CI runner (.github/scripts/lighthouse-collect.js):
 * the CPU multiplier follows the speed measured around each run, a run during which the speed changed is
 * repeated, a runner out of range ends red, and a page near its budget is measured more often. Chrome and LHCI are stand-ins with given speeds; one test
 * measures in the real Chrome.
 *
 * Counter-checks (measured 25.12.2026, each alone):
 *   A  the multiplier stays the configured 4 whatever the speed → red “the multiplier follows the speed of
 *      the runner”
 *   B  inRange answers yes to every speed → red “a runner out of range ends red and says so”
 *   C  the comparison with DRIFT removed → red “a run during which the runner changed its speed is repeated”
 *   D  `plain` leaves line breaks and `::` in → red “text from a report cannot give the workflow a command”
 *   E  the speed counts at most as the reference → red “a fast runner gets a higher multiplier, or the check
 *      would be easier there”
 *   F  --disable-renderer-backgrounding taken off the probe's Chrome → red “the probe measures in the foreground”
 *   G  only medians above the budget are measured again → red “a page near its budget gets three times the runs”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SCRIPTS, scratch, fakeBin } = require('../helpers/workflows');
const { chrome } = require('../helpers/app-browser');

const URLS = ['https://localhost:3443/?page=parts#/teile'];
const ASSERT = { assertions: { 'total-blocking-time': ['error', { maxNumericValue: 200 }] } };

/**
 * Runs the script with a Chrome that reports `speeds` one after the other (the last one stays) and an LHCI
 * whose recording carries the speed `at` its start (by default the last one reported) and whose report
 * carries the multiplier it was judged with.
 * @param {import('node:test').TestContext} t
 * @param {{ speeds: number[], at?: number, runs?: number, throttlingMethod?: string, failing?: number, audits?: object, chromePath?: string }} o
 */
function collect(t, { speeds, at, runs = 3, throttlingMethod = 'simulate', failing = 0, audits = {}, chromePath }) {
  const dir = scratch(t, 'lighthouse-');
  const config = path.join(dir, 'phone.json');
  const settings =
    throttlingMethod === 'simulate' ? { throttlingMethod, throttling: { cpuSlowdownMultiplier: 4 } } : {};
  fs.writeFileSync(
    config,
    JSON.stringify({ ci: { collect: { url: URLS, numberOfRuns: runs, settings }, assert: ASSERT } }),
  );
  fs.writeFileSync(path.join(dir, 'speeds'), `${speeds.join('\n')}\n`);
  const report = {
    environment: { benchmarkIndex: 2222 },
    configSettings: { throttling: { cpuSlowdownMultiplier: 1 } },
    audits: {
      'largest-contentful-paint': { numericValue: 2000 },
      'total-blocking-time': { numericValue: 100 },
      'cumulative-layout-shift': { numericValue: 0 },
      ...audits,
    },
  };
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report));
  const speed = `s=$(sed -n "$(wc -l < "${dir}/probes")p" "${dir}/speeds"); s=\${s:-$(tail -n 1 "${dir}/speeds")}`;
  const bin = fakeBin(t, {
    chrome: `echo "$*" > "${dir}/chrome-flags"; echo x >> "${dir}/probes"\n${speed}\necho "<title>index=1,$s,$s,9999</title>"`,
    npx: `for a in "$@"; do case "$a" in
  --gather-mode=*) recording=\${a#*=} ;; --audit-mode=*) judged=\${a#*=} ;;
  --cli-flags-path=*) flags=\${a#*=} ;; --output-path=*) file=\${a#*=} ;;
esac; done
if [ -n "$judged" ]; then
  cmp -s <(jq .throttling "$flags") <(jq .settings.throttling "$judged/artifacts.json") || exit 1
  jq --slurpfile a "$judged/artifacts.json" '.configSettings = $a[0].settings' "${dir}/report.json" > "$file"
  exit
fi
echo "$*" >> "${dir}/calls"; n=$(wc -l < "${dir}/calls")
[ "$n" -gt ${failing} ] || exit 1
if [ -z "$recording" ]; then cp "${dir}/report.json" ".lighthouseci/lhr-$n.json"; exit; fi
${speed}
mkdir "$recording"
jq --argjson s "${at ?? '$s'}" '{ settings: ., BenchmarkIndex: $s }' "$flags" > "$recording/artifacts.json"`,
  });
  const summary = path.join(dir, 'summary');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'lighthouse-collect.js'), config], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      CHROME_PATH: chromePath ?? path.join(bin, 'chrome'),
      LHCI_VERSION: '0.0.0',
      LIGHTHOUSE_PROBE_PAUSE_MS: '1',
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  const reports = path.join(dir, '.lighthouseci');
  const multipliers = (fs.existsSync(reports) ? fs.readdirSync(reports) : [])
    .sort()
    .map(
      f => JSON.parse(fs.readFileSync(path.join(reports, f), 'utf8')).configSettings.throttling.cpuSlowdownMultiplier,
    );
  const flags = path.join(dir, 'chrome-flags');
  return {
    chromeFlags: fs.existsSync(flags) ? fs.readFileSync(flags, 'utf8') : '',
    status: r.status,
    log: r.stdout + r.stderr,
    summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '',
    multipliers,
    probes: fs.existsSync(path.join(dir, 'probes')) ? fs.readFileSync(path.join(dir, 'probes'), 'utf8').length / 2 : 0,
  };
}

test('the multiplier follows the speed of the runner', t => {
  assert.deepEqual(collect(t, { speeds: [2600] }).multipliers, [4, 4, 4], 'the usual runner keeps the configured 4');
  assert.deepEqual(collect(t, { speeds: [1300] }).multipliers, [2, 2, 2], 'half the speed, half the multiplier');
  assert.deepEqual(
    collect(t, { speeds: [3900] }).multipliers,
    [6, 6, 6],
    'a fast runner gets a higher multiplier, or the check would be easier there',
  );
  assert.deepEqual(
    collect(t, { speeds: [2600, 2080, 1560], at: 2080 }).multipliers,
    [3.47, 2.93, 2.67],
    'each run counts the mean of the speeds before, at and after it',
  );
});

test('a runner out of range ends red and says so', t => {
  for (const speed of [1000, 5300]) {
    const r = collect(t, { speeds: [speed] });
    assert.equal(r.status, 1, `index ${speed} passed`);
    assert.deepEqual(r.multipliers, [], 'nothing is measured on a runner that cannot be judged');
    assert.match(r.log, /::error title=Lighthouse: runner not judgeable::speed index .*says nothing about the app/);
  }
  const back = collect(t, { speeds: [900, 900, 2600] });
  assert.equal(back.status, 0, 'a busy neighbour that leaves costs no job');
  assert.deepEqual(back.multipliers, [4, 4, 4]);
});

test('a run during which the runner changed its speed is repeated', t => {
  const once = collect(t, { speeds: [2600, 1200, 1300] });
  assert.equal(once.status, 0);
  assert.equal(once.multipliers.length, 3);
  assert.ok(Math.max(...once.multipliers) <= 2, 'the run started at 2600 and ended at 1200 does not count');
  assert.match(once.summary, /changed its speed: 1\./);

  const restless = collect(t, { speeds: Array.from({ length: 40 }, (_, i) => (i % 2 ? 1200 : 2600)) });
  assert.equal(restless.status, 1, 'a runner that never settles passed');
  assert.match(restless.log, /::error title=Lighthouse: runner not judgeable::parts: in 6 runs the speed changed/);
});

test('a page near its budget gets three times the runs, whether under or over it', t => {
  const runs = (/** @type {number} */ tbt) =>
    collect(t, { speeds: [2600], runs: 1, audits: { 'total-blocking-time': { numericValue: tbt } } }).multipliers
      .length;
  assert.equal(runs(250), 3, 'just over the budget');
  assert.equal(runs(150), 3, 'just under: a lucky draw hides a slow page as well');
  assert.equal(runs(139), 1, 'clearly fast');
  assert.equal(runs(261), 1, 'clearly slow: no second chance');
});

// Chrome decides by chance which start counts as background, so a measurement would only be red now and then.
test('the probe measures in the foreground', t => {
  assert.match(collect(t, { speeds: [2600], runs: 1 }).chromeFlags, /--disable-renderer-backgrounding/);
});

test('speed and multiplier stand beside the medians, desktop stays uncorrected', t => {
  const phone = collect(t, { speeds: [2080] });
  assert.match(phone.summary, /\| parts \| 3 \| 2000 \| 100 \| 0\.000 \| 2080 \| 3\.2 \|/);
  assert.match(phone.log, /parts: runner speed index 2080, 2080, 2080 .*, CPU multiplier 3\.2, .*TBT 100 ms/);
  const desktop = collect(t, { speeds: [900], throttlingMethod: 'preset' });
  assert.equal(desktop.status, 0);
  assert.equal(desktop.probes, 0);
  assert.deepEqual(desktop.multipliers, [1, 1, 1]);
});

test('a run without a result is repeated, at most three times per page', t => {
  assert.deepEqual(collect(t, { speeds: [2600], failing: 3 }).multipliers, [4, 4, 4]);
  const broken = collect(t, { speeds: [2600], failing: 99 });
  assert.equal(broken.status, 1);
  assert.match(broken.log, /more than 3 runs without a result/);
  const empty = collect(t, { speeds: [2600], audits: { 'total-blocking-time': { errorMessage: 'NO_NAVSTART' } } });
  assert.equal(empty.status, 1, 'a report without a value is no result');
});

test('text from a report cannot give the workflow a command', t => {
  const r = collect(t, {
    speeds: [2600],
    runs: 1,
    audits: {
      'cumulative-layout-shift': { numericValue: 0.05 },
      'layout-shifts': {
        details: { items: [{ score: 0.05, node: { selector: 'div\n::error::forged\r\n::add-mask::a' } }] },
      },
    },
  });
  assert.equal(r.status, 0);
  assert.match(r.log, /^shifts parts: 0\.050 div/m, 'the shift is named');
  assert.doesNotMatch(r.log, /^::(error|add-mask)::/m);
});

test('the speed is measured in the real Chrome', t => {
  const bin = chrome();
  if (!bin) {
    t.skip('no Chrome found');
    return;
  }
  const { log } = collect(t, { speeds: [2600], runs: 1, chromePath: bin });
  const index = Number(/runner speed index (\d+)/.exec(log)?.[1]);
  assert.ok(index > 50 && index < 50_000, `no plausible speed: ${log}`);
});
