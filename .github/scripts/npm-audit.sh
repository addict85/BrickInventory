#!/usr/bin/env bash
# npm audit of what reaches the service (--omit=dev) plus the devDependencies shipped to the browser
# (public/vendor). Red from "moderate" on; the answer is read, so a hanging registry is told apart
# from a finding, with exactly one retry for an unreadable answer. Run in Web-App/.
set -uo pipefail
tmp="${RUNNER_TEMP:-/tmp}"
for attempt in 1 2; do
  npm audit --omit=dev --json --fetch-timeout=60000 > "$tmp/audit.json" 2> "$tmp/audit.err" || true
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).metadata.vulnerabilities' "$tmp/audit.json" 2>/dev/null && break
  [ "$attempt" = 1 ] || {
    echo "::error title=npm audit ohne auswertbare Antwort::$(tail -c 1500 "$tmp/audit.err" | tr '\n' ' ')"
    exit 1
  }
done
npm audit --json --fetch-timeout=60000 > "$tmp/audit-full.json" 2>/dev/null || true
node - "$tmp/audit.json" "$tmp/audit-full.json" <<'EOF'
const fs = require('fs');
const SEVERE = ['moderate', 'high', 'critical'];
const [runtime, full] = process.argv.slice(2).map(f => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
});
const red = [];
for (const name of ['pdfjs-dist', 'qrcodejs']) {
  const v = (full?.vulnerabilities || {})[name];
  if (v && SEVERE.includes(v.severity)) red.push(`${name} (public/vendor, ${v.severity})`);
}
for (const [name, v] of Object.entries(runtime.vulnerabilities || {}))
  if (SEVERE.includes(v.severity))
    red.push(`${name} (${v.severity}) — ${(v.via || []).map(x => (typeof x === 'string' ? x : x.title)).join('; ')}`);
const state = Object.entries(runtime.metadata.vulnerabilities).map(([k, n]) => `${k}=${n}`).join(' ');
for (const r of red) console.log(`::error title=Schwachstelle::${r}`);
console.log(red.length ? `::error title=npm audit::${red.length} findings — ${state}` : `::notice title=npm audit::none from "moderate" on — ${state}`);
process.exit(red.length ? 1 : 0);
EOF
