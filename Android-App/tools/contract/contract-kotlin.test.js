/**
 * The app's routes against the server's contract (src/contract/, as JSON schema as in
 * docs/openapi-v2.json). The Kotlin types themselves are generated from the contract
 * (contract-kotlin-dtos.test.js checks that the files are up to date); what remains here is that every
 * route of the app reads and sends exactly the generated type of its schema.
 *
 * Counter-checks (measured 14.11.2026):
 *   A  in the contract the route GET /api/v2/parts/stats renamed → red: “every route of the app
 *      has a contract”
 *   B  in SetsApi.kt getSetDetail with Response<SetsResponse> instead of SetResponse → red:
 *      “the app reads every response with the generated type of its schema”
 *   C  in AccountApi.kt login with @Body QrLoginRequest → red: “every body of the app is the
 *      generated body of its route”
 *   D  in contract-kotlin-mapping.js ANFRAGEN an invented route added → red: “every
 *      body of the app is the generated body of its route” (dead body)
 *   E  (05.11.2026) in the contract the query of GET /api/v2/sets without `page_size` → red:
 *      “every query parameter of the app is in the contract”
 *   F  in ErrorCode.kt BARCODE_NO_SET("barcode_no_set") → red: “every error code
 *      of the app is in the contract” names barcode_no_set
 *   G  (14.11.2026) in AccountApi.kt "api/v2/settings/default-condition" with an appended x →
 *      red: “shared/app-interface.json is up to date” (and “every route of the app …”)
 */
// Runs in the Android run (android.yml, contract job); the web suite reads no Kotlin source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { kotlinErrorCodes, readRoutes, writeRoutes } = require('./kotlin-contract.js');
const { ANDROID, API } = require('./app-interface.js');
// Generator and name mapping of the Kotlin types live with the contract (Web-App/scripts).
const SCRIPTS = path.join(ANDROID, '..', 'Web-App', 'scripts');
const { className: className, SOURCE_ROOT, MAIN, present } = require(path.join(SCRIPTS, 'contract-kotlin-dtos.js'));
const Z = require(path.join(SCRIPTS, 'contract-kotlin-mapping.js'));
// The contract as the server publishes it (npm run contract:openapi).
const doc = JSON.parse(fs.readFileSync(path.join(ANDROID, '..', 'Web-App', 'docs', 'openapi-v2.json'), 'utf8'));
const routes = [
  ...readRoutes(API).map(r => ({
    method: 'GET',
    path: r.path,
    type: r.type,
    query: r.query,
    body: null,
  })),
  ...writeRoutes(API),
];
const generated = present()
  .filter((/** @type {string} */ n) => n.startsWith(`${MAIN}/`))
  .map((/** @type {string} */ n) => fs.readFileSync(path.join(SOURCE_ROOT, n), 'utf8'))
  .join('\n');
const generatedNames = new Set([...generated.matchAll(/^(?:data |enum )?class (\w+)/gm)].map(m => m[1]));
/** @param {string} p */
const uniform = p => p.replace(/\{\w+\}/g, '{}');
/** Path of the app → operation in the contract. @param {string} method @param {string} path */
function operation(method, path) {
  const hits = Object.entries(doc.paths).filter(([p]) => uniform(p) === uniform(path));
  return hits.length === 1 ? hits[0][1][method.toLowerCase()] : undefined;
}
/** The Kotlin name the generator gives a schema. @param {string} ref */
const kotlinName = ref => {
  const n = className(ref.split('/').pop() ?? '');
  return /** @type {Record<string, string>} */ (Z.NAMES)[n] ?? n;
};

// Responses without a JSON type: files and empty bodies.
const WITHOUT_SCHEMA = new Set(['ResponseBody', 'Unit']);
// Bodies the app still builds as Map or JsonObject; every entry is an open remainder.
const FREE_BODIES = new Set(['Map', 'JsonObject']);

test('every route of the app has a contract', () => {
  assert.ok(routes.length > 100, `only ${routes.length} routes read; does the reader still work?`);
  const without = routes.filter(r => !operation(r.method, r.path)).map(r => `${r.method} ${r.path}`);
  assert.deepEqual(without, []);
});

test('the app reads every response with the generated type of its schema', () => {
  const wrong = [];
  let checked = 0;
  for (const r of routes) {
    const ref = operation(r.method, r.path)?.responses?.[200]?.content?.['application/json']?.schema?.$ref;
    if (!ref) {
      if (r.type && !WITHOUT_SCHEMA.has(r.type))
        wrong.push(`${r.method} ${r.path}: Kotlin reads ${r.type}, the contract says no JSON`);
      continue;
    }
    checked++;
    const want = kotlinName(ref);
    if (r.type !== want) wrong.push(`${r.method} ${r.path}: Kotlin ${r.type}, generated ${want}`);
    if (!generatedNames.has(want)) wrong.push(`${r.method} ${r.path}: ${want} is missing in the generated Contract*.kt`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(checked >= 140, `only ${checked} response types compared`);
});

test('every body of the app is the generated body of its route', () => {
  const requests = Object.entries(/** @type {Record<string, string>} */ (Z.REQUESTS));
  const wrong = [];
  let checked = 0;
  for (const r of routes.filter(x => x.body && !FREE_BODIES.has(x.body))) {
    checked++;
    const want = requests.find(([k]) => {
      const [m, p] = k.split(' ');
      return m === r.method && uniform(p ?? '') === uniform(r.path);
    })?.[1];
    if (!operation(r.method, r.path)?.requestBody)
      wrong.push(`${r.method} ${r.path}: the contract takes no body`);
    if (r.body !== want) wrong.push(`${r.method} ${r.path}: Kotlin sends ${r.body}, generated ${want ?? '—'}`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(checked >= 40, `only ${checked} bodies compared`);
  const dead = Object.keys(Z.REQUESTS).filter(k => {
    const [m, p] = k.split(' ');
    return !routes.some(r => r.method === m && uniform(r.path) === uniform(p ?? ''));
  });
  assert.deepEqual(dead, [], 'a body without a route of the app is dead code in the generator');
});

test('every query parameter of the app is in the contract', () => {
  const missing = [];
  let checked = 0;
  for (const r of routes) {
    const names = new Set(
      (operation(r.method, r.path)?.parameters ?? []).filter(p => p.in === 'query').map(p => p.name),
    );
    for (const a of r.query ?? []) {
      checked++;
      if (!names.has(a.name)) missing.push(`${r.method} ${r.path} ?${a.name}`);
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(checked >= 50, `only ${checked} query parameters compared`);
});

test('every error code of the app is in the contract', () => {
  const file = path.join(
    ANDROID,
    'core-model',
    'src',
    'main',
    'java',
    'ch',
    'brickinventoryapp',
    'model',
    'domain',
    'ErrorCode.kt',
  );
  const codes = kotlinErrorCodes(file);
  assert.ok(codes.length >= 10, `only ${codes.length} error codes read from ErrorCode.kt`);
  const inContract = new Set(doc.components.schemas.ErrorCode?.enum ?? []);
  assert.deepEqual(
    codes.filter(k => !inContract.has(k)),
    [],
  );
});

// The web suite reads the app only via this file; it must say what the source says.
test('shared/app-interface.json is up to date', () => {
  const { appInterface, TARGET } = require('./app-interface.js');
  const file = JSON.parse(fs.readFileSync(TARGET, 'utf8'));
  assert.ok(file.routes.length > 100, `only ${file.routes.length} routes in the file`);
  assert.deepEqual(file, appInterface(), 'node Android-App/tools/contract/app-interface.js');
});
