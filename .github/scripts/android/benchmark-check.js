#!/usr/bin/env node
// Compares the Macrobenchmark results (benchmarkData.json) with the gate in
// Android-App/baselineprofile/benchmark-gate.json: every gated metric may be at most `maxRegression` worse than
// the median of the last `reference` runs in the history, without a history than the `committed` value (with its
// own, wider `committedRegression`); `limits` are absolute caps every gated metric needs, so that an empty history
// or a slow creep over many runs cannot pass anything; `ratios` hold one metric against another (a large stock may
// slow the cold start only so much). A gated benchmark missing from the results fails: a skipped run is not fast.
// Usage: node benchmark-check.js <gate.json> --history <history.json> [--record <out.json> --sha <sha>] <benchmarkData.json>...
const fs = require('node:fs');

function options(argv) {
  const o = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--history') o.history = argv[++i];
    else if (argv[i] === '--record') o.record = argv[++i];
    else if (argv[i] === '--sha') o.sha = argv[++i];
    else o.files.push(argv[i]);
  }
  return o;
}

/** benchmark name → result, named `Class.method[param]` like the gate. */
function readResults(files) {
  const results = new Map();
  for (const file of files)
    for (const b of JSON.parse(fs.readFileSync(file, 'utf8')).benchmarks ?? [])
      results.set(`${b.className.split('.').pop()}.${b.name}`, b);
  return results;
}

/**
 * What a metric may be: the reference plus a share of its size, but at least the unit's margin. A frame overrun
 * lies around zero, below it when frames are early, where a percentage would allow nothing, or less than now.
 */
function allowed(reference, share, path, margins = {}) {
  const unit = Object.keys(margins).find(u => new RegExp(`${u}(\\.|$)`).test(path));
  return reference + Math.max(Math.abs(reference) * share, unit ? margins[unit] : 0);
}

const valueOf = (results, name, path) => path.split('.').reduce((o, k) => o?.[k], results.get(name));

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function readHistory(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { runs: [] };
  }
}

/** The gate's verdict: the lines to print and the failures among them. */
function check(gate, results, history) {
  const lines = [];
  const failures = [];
  const warnings = [];
  const measured = {};
  const recent = history.runs.slice(-(gate.reference ?? 3));
  for (const [name, paths] of Object.entries(gate.gated ?? {})) {
    if (!results.has(name)) {
      failures.push(`${name}: no result`);
      continue;
    }
    for (const path of paths) {
      const key = `${name} ${path}`;
      const value = valueOf(results, name, path);
      if (typeof value !== 'number') {
        failures.push(`${key}: missing`);
        continue;
      }
      measured[key] = value;
      if (typeof gate.limits?.[name]?.[path] !== 'number') failures.push(`${key}: no limit in the gate`);
      const before = recent.map(r => r.values?.[key]).filter(v => typeof v === 'number');
      const committed = gate.committed?.[key];
      if (!before.length && typeof committed !== 'number') {
        const open = `${key}: ${value} (no reference yet, only the limit)`;
        lines.push(open);
        warnings.push(open);
        continue;
      }
      const reference = before.length ? median(before) : committed;
      const share = before.length ? gate.maxRegression : gate.committedRegression;
      const most = allowed(reference, share, path, gate.margins);
      const from = before.length ? `median of ${before.length} runs` : 'committed reference';
      const line = `${key}: ${value} (${from} ${reference}, at most ${most.toFixed(1)})`;
      lines.push(line);
      if (value > most) failures.push(line);
    }
  }
  for (const [name, caps] of Object.entries(gate.limits ?? {})) {
    if (name.startsWith('_')) continue;
    for (const [path, cap] of Object.entries(caps)) {
      if (path.startsWith('_')) continue;
      const value = valueOf(results, name, path);
      const line = `${name} ${path}: ${value ?? 'missing'} (limit ${cap})`;
      lines.push(line);
      if (typeof value !== 'number' || value > cap) failures.push(line);
    }
  }
  for (const r of gate.ratios ?? []) {
    const [ofName, ofPath] = r.of.split(' ');
    const [toName, toPath] = r.to.split(' ');
    const of = valueOf(results, ofName, ofPath);
    const to = valueOf(results, toName, toPath);
    const ratio = typeof of === 'number' && typeof to === 'number' && to > 0 ? of / to : null;
    const line = `${r.of} / ${r.to}: ${ratio?.toFixed(2) ?? 'missing'} (at most ${r.max})`;
    lines.push(line);
    if (ratio === null || ratio > r.max) failures.push(line);
  }
  return { lines, failures, warnings, measured };
}

if (require.main === module) {
  const [gateFile, ...rest] = process.argv.slice(2);
  const o = options(rest);
  if (!gateFile || !o.history || o.files.length === 0) {
    console.error('usage: benchmark-check.js <gate.json> --history <history.json> [--record <out.json> --sha <sha>] <benchmarkData.json>...');
    process.exit(2);
  }
  const gate = JSON.parse(fs.readFileSync(gateFile, 'utf8'));
  const history = readHistory(o.history);
  const { lines, failures, warnings, measured } = check(gate, readResults(o.files), history);
  for (const l of lines) console.log(l);
  // As an annotation: in the log alone a gate without a reference looks like one that compares.
  for (const w of warnings) console.log(`::warning::benchmark ${w}`);
  for (const f of failures) console.log(`::error::benchmark ${f}`);
  // Only a passing run becomes a reference: a regression must not raise the bar it failed.
  if (o.record && !failures.length) {
    const runs = [...history.runs, { sha: o.sha ?? null, values: measured }].slice(-(gate.keep ?? 10));
    fs.writeFileSync(o.record, `${JSON.stringify({ runs }, null, 2)}\n`);
  }
  process.exit(failures.length ? 1 : 0);
}

module.exports = { allowed, check, median };
