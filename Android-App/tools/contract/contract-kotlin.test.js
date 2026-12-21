/**
 * The app's side of the contract: its Retrofit interfaces and shared/app-interface.json are generated
 * from the contract and the route list app-api.json (Web-App/scripts/generate/contract-kotlin-api.js), and the
 * generator refuses what the contract does not have. The error codes are the one list still written
 * by hand in Kotlin.
 *
 * Counter-checks (01.12.2026):
 *   A  in contract-kotlin-api.js operation() without its `if (!op) throw` → red:
 *      “the generator refuses a route the contract does not have”
 *   B  the query check in functionText() removed → red: “… a query parameter …”
 *   D  the address check in addresses() removed → red: “… an address that starts no path …”
 *   C  a hand edit in SetsApi.kt (getSetDetail returning SetsResponse) → red: “the interfaces in core-data-remote
 *      are the generated ones”
 *   G  (01.12.2026) the deprecated check in functionText() removed → red: “… a query parameter the contract
 *      marks deprecated”
 *   F  in ErrorCode.kt BARCODE_NO_SET("barcode_no_set") → red: “every error code
 *      of the app is in the contract” names barcode_no_set
 *   H  (02.12.2026) the declaredIn check in files() removed → red: “… a function name in two areas”
 */
// Runs in the Android run (android.yml, contract job); the web suite reads no Kotlin source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ANDROID = path.join(__dirname, '..', '..');
const api = require(path.join(ANDROID, '..', 'Web-App', 'scripts', 'generate', 'contract-kotlin-api.js'));
// The contract as the server publishes it (npm run contract).
const doc = JSON.parse(fs.readFileSync(path.join(ANDROID, '..', 'Web-App', 'docs', 'openapi-v2.json'), 'utf8'));
const spec = () => JSON.parse(fs.readFileSync(api.SPEC, 'utf8'));

test('the interfaces in core-data-remote are the generated ones', () => {
  const want = api.files(doc);
  assert.ok(Object.keys(want).length >= 10, 'fewer interface files than expected');
  for (const [name, text] of Object.entries(want))
    assert.equal(fs.readFileSync(path.join(api.TARGET_DIR, name), 'utf8'), text, `${name}: npm run contract`);
  assert.equal(fs.readFileSync(api.ADDRESSES_FILE, 'utf8'), api.addressesKotlin(doc), 'ApiAddresses.kt: npm run contract');
});

test('the generator refuses a route the contract does not have', () => {
  const s = spec();
  s.interfaces[0].functions[0].route = 'GET /api/v2/does-not-exist';
  assert.throws(() => api.files(doc, s), /not in the contract/);
});

test('the generator refuses an address that starts no path of the contract', () => {
  const s = spec();
  s.addresses.VOUCHERS.path = 'api/v2/nowhere/';
  assert.throws(() => api.addresses(doc, s), /VOUCHERS/);
});

test('the generator refuses a function name in two areas', () => {
  const s = spec();
  const [a, b] = s.interfaces;
  b.functions.push({ ...a.functions[0] });
  assert.throws(() => api.files(doc, s), new RegExp(`${a.functions[0].name} is declared in ${a.name} and ${b.name}`));
});

test('the generator refuses a query parameter the contract does not have', () => {
  const s = spec();
  const fn = s.interfaces.flatMap(i => i.functions).find(f => f.params.some(p => p.in === 'query'));
  fn.params.find(p => p.in === 'query').wire = 'invented';
  assert.throws(() => api.files(doc, s), /\?invented/);
});

test('the generator refuses a query parameter the contract marks deprecated', () => {
  const s = spec();
  const fn = s.interfaces.flatMap(i => i.functions).find(f => f.route === 'GET /api/v2/storage/locations');
  fn.params.push({ in: 'query', wire: 'accounts', name: 'accounts', type: 'String?', default: 'null' });
  assert.throws(() => api.files(doc, s), /\?accounts, which .* marks deprecated/);
});

test('every error code of the app is in the contract', () => {
  const file = path.join(ANDROID, 'core-model', 'src', 'main', 'java', 'ch', 'brickinventoryapp', 'model', 'domain', 'ErrorCode.kt');
  const codes = [...fs.readFileSync(file, 'utf8').matchAll(/^\s+[A-Z_]+\("([a-z][a-z0-9_]*)"\)/gm)].map(m => m[1]);
  assert.ok(codes.length >= 10, `only ${codes.length} error codes read from ErrorCode.kt`);
  const inContract = new Set(doc.components.schemas.ErrorCode?.enum ?? []);
  assert.deepEqual(
    codes.filter(k => !inContract.has(k)),
    [],
  );
});
