'use strict';
// Temporary: records the pages that come close to the budget, judges every recording with several CPU
// multipliers and prints the candidate yardsticks beside it. One RESULT line per run.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const probes = require('./probes');
const src = fs.readFileSync(path.join(__dirname, '..', 'lighthouse-collect.js'), 'utf8').split('const configFile = process.argv[2];')[0];
const { hostIndex } = new Function('require', 'process', `${src.replace(/^#!.*/, '')}\nreturn { hostIndex };`)(require, process);
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).ci.collect;
const lh = (...a) => spawnSync('npx', ['--yes', `--package=@lhci/cli@${process.env.LHCI_VERSION}`, '--', 'lighthouse', ...a], { stdio: ['ignore', 'ignore', 'inherit'] }).status === 0;
console.log('HOST', os.cpus()[0].model, os.cpus().length);
for (const url of config.url.filter(u => /=(parts|finances|set-detail|gallery)#/.test(u)))
  for (let i = 0; i < 4; i++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-')), rec = path.join(dir, 'rec'), flags = path.join(dir, 'f.json');
    const write = m => fs.writeFileSync(flags, JSON.stringify({ ...config.settings, throttling: { ...config.settings.throttling, cpuSlowdownMultiplier: m } }));
    write(4);
    const out = { page: new URL(url).searchParams.get('page'), index: hostIndex() };
    for (const k of probes.kinds) out[k] = [probes.one(k), probes.one(k), probes.one(k)];
    if (lh(url, `--cli-flags-path=${flags}`, '--quiet', `--gather-mode=${rec}`)) {
      const f = path.join(rec, 'artifacts.json'), a = JSON.parse(fs.readFileSync(f, 'utf8'));
      out.at = a.BenchmarkIndex; out.tbt = {};
      for (const m of [2.5, 3.25, 4, 5, 6, 7]) {
        a.settings.throttling.cpuSlowdownMultiplier = m; fs.writeFileSync(f, JSON.stringify(a)); write(m);
        const o = path.join(dir, 'o.json');
        if (!lh(url, `--cli-flags-path=${flags}`, '--quiet', `--audit-mode=${rec}`, '--output=json', `--output-path=${o}`)) continue;
        const r = JSON.parse(fs.readFileSync(o, 'utf8')).audits;
        out.tbt[m] = Math.round(r['total-blocking-time'].numericValue);
        if (m === 4) out.work = Math.round((r['mainthread-work-breakdown'].numericValue ?? 0) / 4);
      }
    }
    console.log('RESULT', JSON.stringify(out));
    fs.rmSync(dir, { recursive: true, force: true });
  }
