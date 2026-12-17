/**
 * The UI reads the responses of api() with the contract's types:
 * frontend-types/contract.d.ts is generated from docs/openapi-v2.json, and
 * frontend-types/api.d.ts assigns each path its route. Checked with
 * tsc on a probe which accesses pass and which do not.
 *
 * Counter-checks (measured 05.11.2026):
 *   B  in api.d.ts Genaueste omitted (all matching routes instead of the
 *      most specific) → red: “api(): every path gets the response of its route”
 *      and “/v2/sets/:nr/parts-list only hits its route”
 *   C  in api.d.ts ErrorClose replaced by ApiError → red: “without checking
 *      success a field is undefined, not unknown”
 *   D  (01.12.2026) in object() the @deprecated line left out → red: “a deprecated field carries
 *      @deprecated …”; withoutDeprecated() returning the text unchanged → red: same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/** Checks a probe against the types; returns the messages per line. @param {string} probe */
function check(probe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertrag-typen-'));
  try {
    fs.writeFileSync(path.join(dir, 'probe.js'), probe);
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          allowJs: true,
          checkJs: true,
          noEmit: true,
          target: 'es2022',
          module: 'es2022',
          moduleResolution: 'bundler',
          moduleDetection: 'force',
          strict: true,
          types: [],
          skipLibCheck: true,
        },
        files: ['probe.js', path.join(ROOT, 'frontend-types', 'api.d.ts')],
      }),
    );
    const r = spawnSync(process.execPath, [TSC, '-p', dir], { encoding: 'utf8' });
    const lines = (r.stdout + r.stderr).split('\n').filter(line => /error TS/.test(line));
    /** @type {Record<number, string>} */
    const per = {};
    for (const line of lines) {
      const m = line.match(/probe\.js\((\d+),/);
      if (m) per[+m[1]] = (per[+m[1]] ? per[+m[1]] + '\n' : '') + line;
    }
    return per;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const HEADER = `/**
 * @template {string} M @template {string} P
 * @param {M} m @param {P} p
 * @returns {Promise<import(${JSON.stringify(path.join(ROOT, 'frontend-types', 'api'))}).ApiResponse<M, P>>}
 */
async function api(m, p) { return /** @type {any} */ (null); }
/** @param {number} n */ function num(n) { return n; }
const nr = String(Math.random());
`;

test('api(): every path gets the response of its route', () => {
  // Every line from the third on should be red exactly when it ends with FEHLT.
  const cases = [
    "api('GET', '/v2/sets').then(d => { if (d.success) num(d.total); });",
    "api('GET', '/v2/sets').then(d => { if (d.success) num(d.gibtsnicht); }); // FEHLT",
    "api('GET', `/v2/sets?${nr}`).then(d => { if (d.success) num(d.total); });",
    "api('GET', `/v2/stats${nr}`).then(d => { if (d.success) num(d.stats?.total_sets ?? 0); });",
    "api('GET', `/v2/sets/${nr}/parts-list`).then(d => { if (d.success) num(d.parts.length); });",
    "api('GET', `/v2/sets/${nr}`).then(d => { if (d.success) num(d.parts.length); }); // FEHLT",
    "api('GET', '/v2/sets').then(d => { num(d.total); }); // FEHLT",
    "api('GET', '/v2/sets/' + nr).then(d => { num(d.waswillstdu); });",
  ];
  const probe = HEADER + cases.join('\n') + '\n';
  const offset = HEADER.split('\n').length - 1;
  const messages = check(probe);
  cases.forEach((f, i) => {
    const rot = !!messages[offset + i + 1];
    const want = f.endsWith('// FEHLT');
    assert.equal(rot, want, `${want ? 'erwartet rot' : 'erwartet grün'}: ${f}\n${messages[offset + i + 1] || ''}`);
  });
});

test('/v2/sets/:nr/parts-list only hits its route', () => {
  const m = check(
    HEADER + "api('GET', `/v2/sets/${nr}/parts-list`).then(d => { if (d.success) num(d.parts.length); });\n",
  );
  assert.deepEqual(Object.values(m), []);
});

test('without checking success a field is undefined, not unknown', () => {
  // Under strict: `d.total` is number | undefined, so with a fallback a number.
  const m = check(HEADER + "api('GET', '/v2/sets').then(d => { num(d.total ?? 0); });\n");
  assert.deepEqual(Object.values(m), []);
});

test('a deprecated field carries @deprecated, and the UI check reads it as gone', () => {
  const { create } = require('../../scripts/generate/contract-frontend-types.js');
  const { withoutDeprecated } = require('../../scripts/checks/check-deprecated.js');
  const d = create({
    components: {
      schemas: {
        Probe: {
          type: 'object',
          properties: {
            pnl_pct: { type: 'string', deprecated: true, description: 'use pnl_percent' },
            pnl_percent: { type: 'number' },
          },
        },
      },
    },
    paths: {},
  });
  assert.match(d, /\/\*\* @deprecated use pnl_percent \*\/\n\s+pnl_pct\?: string;/);
  assert.doesNotMatch(withoutDeprecated(d), /pnl_pct/);
  assert.match(withoutDeprecated(d), /pnl_percent\?: number;/);
});
