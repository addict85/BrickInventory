#!/usr/bin/env node
// Compares the Macrobenchmark results (benchmarkData.json) with the limits in
// Android-App/baselineprofile/benchmark-thresholds.json. A benchmark named there but missing from the
// results fails too: a skipped gallery run must not pass as fast.
// Usage: node benchmark-check.js <thresholds.json> <benchmarkData.json>...
const fs = require('node:fs');

const [thresholdFile, ...resultFiles] = process.argv.slice(2);
if (!thresholdFile || resultFiles.length === 0) {
  console.error('usage: benchmark-check.js <thresholds.json> <benchmarkData.json>...');
  process.exit(2);
}
const limits = JSON.parse(fs.readFileSync(thresholdFile, 'utf8'));
const results = new Map();
for (const file of resultFiles) {
  for (const b of JSON.parse(fs.readFileSync(file, 'utf8')).benchmarks ?? []) {
    results.set(`${b.className.split('.').pop()}.${b.name}`, b);
  }
}
const failures = [];
for (const [name, metrics] of Object.entries(limits)) {
  if (name.startsWith('_')) continue;
  const result = results.get(name);
  if (!result) {
    failures.push(`${name}: no result`);
    continue;
  }
  for (const [path, limit] of Object.entries(metrics)) {
    const value = path.split('.').reduce((o, k) => o?.[k], result);
    const line = `${name} ${path}: ${value ?? 'missing'} (limit ${limit})`;
    console.log(line);
    if (typeof value !== 'number' || value > limit) failures.push(line);
  }
}
for (const f of failures) console.log(`::error::benchmark ${f}`);
process.exit(failures.length ? 1 : 0);
