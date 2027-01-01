#!/usr/bin/env node
'use strict';

/**
 * Collects the Lighthouse runs of one profile: node lighthouse-collect.js <config.json>, in Web-App, with
 * LHCI_VERSION and CHROME_PATH set. The reports land in .lighthouseci, where `lhci assert` judges them; the
 * medians go to the log and to GITHUB_STEP_SUMMARY.
 *
 * Lighthouse multiplies every main thread task of the trace by cpuSlowdownMultiplier. With a fixed
 * multiplier the simulated phone is as slow as the runner happens to be, and because total blocking time
 * counts only what exceeds 50 ms per task, a runner at 70 % of the usual speed doubles it. So the profile
 * with a simulated CPU gets its multiplier from the speed of the host around each run, and the phone stays
 * the same. The multiplier enters only the simulation, not the recording: a page is recorded first (-G),
 * then judged with the speed measured before, at and after its start (-A).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/**
 * The host speed (Lighthouse's benchmarkIndex) at which the configured multiplier applies unchanged. Divided
 * by the multiplier of 4 this is the phone the check stands for: index 650. It is the speed at which a
 * calibrated host reproduces the medians the usual GitHub runner showed with the fixed multiplier of 4,
 * rounded to the strict side. Raising it makes the phone faster and the check easier.
 */
const REFERENCE_INDEX = 2600;
/** Hosts the correction is trusted on, as a share of the reference: below it the multiplier nears 1 and the
 * scatter of the runs outweighs the correction, above it nothing was ever measured. */
const RANGE = { min: 0.4, max: 2 };
/** The largest factor between the speeds measured around one run; beyond it their mean describes neither. */
const DRIFT = 2;
/** Repeats per page: runs without a result, and runs during which the host changed its speed. */
const MAX_ABORTED = 3;
const MAX_UNSTEADY = 5;
/** A host outside RANGE is asked again before the job gives up: a busy neighbour may be gone by then. */
const MAX_PROBES = 6;
const PROBE_PAUSE_MS = Number(process.env.LIGHTHOUSE_PROBE_PAUSE_MS || 20_000);

/**
 * Blocking time scatters by a factor of two and more between runs on one unchanged host. Where the median
 * lies this close to its budget, numberOfRuns cannot tell a slow page from a bad draw, so the page gets three
 * times the runs and the median of all of them counts. The band reaches as far above the budget as below:
 * repeating only red pages would be a second chance, and the check easier.
 */
const NEAR_BUDGET = 0.3;
const RUNS_NEAR_BUDGET = 3;

const METRICS = ['largest-contentful-paint', 'total-blocking-time', 'cumulative-layout-shift'];
const REPORTS = '.lighthouseci';

/** Text from a report or a page, on one line and without Markdown or workflow command characters. */
const plain = value =>
  String(value ?? '?')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/::/g, ': :')
    .replace(/[|`<\[]/g, ' ')
    .slice(0, 200);

const median = values => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

function fail(title, message) {
  console.log(`::error title=${title}::${message}`);
  process.exit(1);
}

/**
 * Runs in Chrome: the two loops of Lighthouse's computeBenchmarkIndex (core/lib/page-functions.js), so the
 * number compares with environment.benchmarkIndex of the reports. Four rounds: the first is still being
 * compiled, and the median of the other three outlasts a short burst beside it.
 */
function benchmark() {
  const perSecond = step => {
    const start = Date.now();
    let iterations = 0;
    while (iterations % 10 !== 0 || Date.now() - start < 500) step(iterations++);
    return iterations / 10 / ((Date.now() - start) / 1000);
  };
  const strings = () => {
    let s = '';
    for (let j = 0; j < 10000; j++) s += 'a';
    if (s.length === 1) throw new Error('keeps the loop from being optimised away');
  };
  const a = [];
  const b = [];
  for (let i = 0; i < 100000; i++) a[i] = b[i] = i;
  const copies = n => {
    const from = n % 2 === 0 ? a : b;
    const to = n % 2 === 0 ? b : a;
    for (let j = 0; j < from.length; j++) to[j] = from[j];
  };
  const rounds = [];
  for (let i = 0; i < 4; i++) rounds.push((perSecond(strings) + perSecond(copies)) / 2);
  document.title = `index=${rounds.map(Math.round).join(',')}`;
}

/** The host's speed now, in the Chrome that Lighthouse uses. Without the flag Lighthouse sets as well, Chrome
 * treats the page as a background one in some starts; V8 then leaves its loops half compiled, the speed reads
 * as half, and a steady host looks like one that changed. */
function hostIndex() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-speed-'));
  try {
    const page = path.join(dir, 'speed.html');
    fs.writeFileSync(page, `<!doctype html><title></title><script>(${benchmark})()</script>`);
    const r = spawnSync(
      process.env.CHROME_PATH || 'google-chrome',
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-renderer-backgrounding',
        `--user-data-dir=${path.join(dir, 'profile')}`,
        '--dump-dom',
        `file://${page}`,
      ],
      { encoding: 'utf8', timeout: 120_000 },
    );
    const rounds = /index=\d+,(\d+),(\d+),(\d+)/.exec(r.stdout ?? '');
    if (!rounds) fail('Lighthouse', `the runner's speed could not be measured: ${plain(r.error?.message ?? r.stderr)}`);
    return median(rounds.slice(1).map(Number));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

const LIMITS = `${REFERENCE_INDEX * RANGE.min} to ${REFERENCE_INDEX * RANGE.max}`;
const inRange = index => index >= REFERENCE_INDEX * RANGE.min && index <= REFERENCE_INDEX * RANGE.max;

/** Ends the job red without a verdict on the app. */
const notJudgeable = why =>
  fail('Lighthouse: runner not judgeable', `${why} This says nothing about the app; the job needs another runner.`);

/** The speed of a host the correction covers; waits for a busy one, and ends the job when it stays outside. */
function judgeableHost() {
  const seen = [];
  while (seen.length < MAX_PROBES) {
    if (seen.length) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PROBE_PAUSE_MS);
    const index = hostIndex();
    if (inRange(index)) return index;
    seen.push(index);
    console.log(`runner speed index ${index}: outside ${LIMITS}, measuring again`);
  }
  return notJudgeable(`speed index ${seen.join(', ')} instead of ${LIMITS}.`);
}

/** A program of the pinned LHCI package. */
const lighthouse = (...args) =>
  spawnSync('npx', ['--yes', `--package=@lhci/cli@${process.env.LHCI_VERSION}`, '--', ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
  }).status === 0;

/** The report in this file, or null when Lighthouse left none or a metric has no value. */
function readReport(file) {
  if (!fs.existsSync(file)) return null;
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (METRICS.every(id => Number.isFinite(report.audits?.[id]?.numericValue))) return report;
  fs.rmSync(file);
  return null;
}

/**
 * One run on a phone of constant speed. `lhci` reads the reports as lhr-<digits>.json.
 * @returns {{ report: any, after: number | null, speeds: number[], multiplier: number | null }}
 */
function phoneRun(url, settings, before, file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lighthouse-run-'));
  try {
    const flags = path.join(dir, 'flags.json');
    const recording = path.join(dir, 'recording');
    fs.writeFileSync(flags, JSON.stringify(settings));
    const common = [url, `--cli-flags-path=${flags}`, '--quiet'];
    if (!lighthouse('lighthouse', ...common, `--gather-mode=${recording}`))
      return { report: null, after: null, speeds: [], multiplier: null };
    const after = hostIndex();
    const artifactsFile = path.join(recording, 'artifacts.json');
    const artifacts = JSON.parse(fs.readFileSync(artifactsFile, 'utf8'));
    const speeds = [before, Math.round(artifacts.BenchmarkIndex), after];
    const index = speeds.reduce((sum, s) => sum + s, 0) / speeds.length;
    if (!inRange(index) || Math.max(...speeds) > Math.min(...speeds) * DRIFT)
      return { report: null, after, speeds, multiplier: null };
    const multiplier = Number(((settings.throttling.cpuSlowdownMultiplier * index) / REFERENCE_INDEX).toFixed(2));
    // Lighthouse refuses to judge a recording with other settings than it was made with, so both change.
    const throttling = { ...settings.throttling, cpuSlowdownMultiplier: multiplier };
    artifacts.settings.throttling.cpuSlowdownMultiplier = multiplier;
    fs.writeFileSync(artifactsFile, JSON.stringify(artifacts));
    fs.writeFileSync(flags, JSON.stringify({ ...settings, throttling }));
    lighthouse('lighthouse', ...common, `--audit-mode=${recording}`, '--output=json', `--output-path=${file}`);
    const report = readReport(file);
    if (report && report.configSettings.throttling.cpuSlowdownMultiplier !== multiplier)
      fail('Lighthouse', 'the report was not made with the corrected CPU multiplier');
    return { report, after, speeds, multiplier };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** One run with the settings as they are; its report file has a name of LHCI's choosing. */
function plainRun(url, configFile) {
  const before = new Set(fs.readdirSync(REPORTS));
  lighthouse('lhci', 'collect', `--config=${configFile}`, `--url=${url}`, '--numberOfRuns=1', '--additive');
  const name = fs.readdirSync(REPORTS).find(f => /^lhr-\d+\.json$/.test(f) && !before.has(f));
  return { report: name ? readReport(path.join(REPORTS, name)) : null };
}

/** Whether the median blocking time of these runs is too close to the budget for a verdict. */
function nearBudget(reports, config) {
  const budget = config.ci.assert?.assertions?.[METRICS[1]]?.[1]?.maxNumericValue;
  return Math.abs(median(reports.map(r => metric(r, METRICS[1]))) - budget) < budget * NEAR_BUDGET;
}

const pageOf = url => new URL(url).searchParams.get('page') ?? url;

/** Every page of the profile, numberOfRuns valid runs each, more where the blocking time is near its budget. */
function collect(configFile) {
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const { url: urls, numberOfRuns, settings } = config.ci.collect;
  const configured = settings.throttlingMethod === 'simulate' ? settings.throttling.cpuSlowdownMultiplier : null;
  const runs = [];
  let repeated = 0;
  let host = null;
  fs.rmSync(REPORTS, { recursive: true, force: true });
  fs.mkdirSync(REPORTS);
  for (const url of urls) {
    const page = plain(pageOf(url));
    const reports = [];
    let wanted = numberOfRuns;
    let aborted = 0;
    let unsteady = 0;
    while (reports.length < wanted) {
      let run;
      if (configured) {
        host ??= judgeableHost();
        run = phoneRun(url, settings, host, path.join(REPORTS, `lhr-${Date.now()}.json`));
        // The measurement after this run is the one before the next.
        host = run.after !== null && inRange(run.after) ? run.after : null;
      } else run = plainRun(url, configFile);
      if (run.speeds?.length && run.multiplier === null) {
        repeated++;
        console.log(`${page}: runner speed index ${run.speeds.join(', ')}: not to be judged, run repeated`);
        if (++unsteady > MAX_UNSTEADY)
          notJudgeable(`${page}: in ${unsteady} runs the speed changed by more than a factor of ${DRIFT} or left ${LIMITS}.`);
        continue;
      }
      if (!run.report) {
        console.log(`::warning title=Lighthouse::${page}: run without a result (${++aborted})`);
        if (aborted > MAX_ABORTED) fail('Lighthouse', `${page}: more than ${MAX_ABORTED} runs without a result`);
        continue;
      }
      if (configured)
        console.log(
          `${page}: runner speed index ${run.speeds.join(', ')} (before, at, after), CPU multiplier ${run.multiplier}, ` +
            `LCP ${ms(run.report, METRICS[0])} ms, TBT ${ms(run.report, METRICS[1])} ms`,
        );
      runs.push({ page, report: run.report, index: run.speeds ? run.speeds.reduce((a, b) => a + b, 0) / 3 : null });
      reports.push(run.report);
      if (reports.length === numberOfRuns && nearBudget(reports, config)) {
        wanted = numberOfRuns * RUNS_NEAR_BUDGET;
        console.log(`${page}: TBT close to the budget after ${numberOfRuns} runs, measuring ${wanted}`);
      }
    }
  }
  return { runs, configured, repeated };
}

const metric = (report, id) => report.audits[id].numericValue;
const ms = (report, id) => Math.round(metric(report, id));

/** The medians of every page, each metric on its own as `lhci assert` judges them, beside the speed. */
function table(name, { runs, configured, repeated }) {
  const rows = [`| ${name} | runs | LCP ms | TBT ms | CLS | runner speed index | CPU multiplier |`, '|---|---|---|---|---|---|---|'];
  for (const page of new Set(runs.map(r => r.page))) {
    const of = value => median(runs.filter(r => r.page === page).map(value));
    rows.push(
      `| ${page} | ${runs.filter(r => r.page === page).length} | ${of(r => ms(r.report, METRICS[0]))} | ${of(r => ms(r.report, METRICS[1]))} | ` +
        `${of(r => metric(r.report, METRICS[2])).toFixed(3)} | ${Math.round(of(r => r.index ?? r.report.environment.benchmarkIndex))} | ` +
        `${of(r => r.report.configSettings.throttling.cpuSlowdownMultiplier)} |`,
    );
  }
  if (configured)
    rows.push('', `Phone of constant speed: index ${REFERENCE_INDEX / configured} (multiplier ${configured} on a runner of index ${REFERENCE_INDEX}). Runs repeated because the runner changed its speed: ${repeated}.`);
  return `${rows.join('\n')}\n`;
}

/** What moved, in every run that shifted at all: a median over the budget names its element. */
function shifts(runs) {
  for (const { page, report } of runs) {
    if (!(metric(report, METRICS[2]) > 0.01)) continue;
    const items = report.audits['layout-shifts']?.details?.items ?? [];
    const named = items.map(s => {
      const causes = (s.subItems?.items ?? []).map(c => plain(c.cause ?? JSON.stringify(c.extra ?? '')));
      return `${Number(s.score ?? 0).toFixed(3)} ${plain(s.node?.selector)} [${causes.join('; ')}]`;
    });
    console.log(`shifts ${page}: ${named.join(' | ')}`);
  }
}

const configFile = process.argv[2];
const collected = collect(configFile);
const text = table(path.basename(configFile, '.json'), collected);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
shifts(collected.runs);
