/**
 * The Kotlin generators on a fixed small contract (test/fixtures/contract-kotlin): the data classes,
 * enums and test builders of contract-kotlin-dtos.js and the Retrofit interface of contract-kotlin-api.js
 * must equal the reviewed files under expected/. The real contract only shows that the checked-in files
 * are current; a change of the generators shows up here as a diff of a few readable lines.
 * After a deliberate change: UPDATE_SNAPSHOTS=1 node scripts/test-run.js test/contract/contract-kotlin-snapshot.test.js
 * and review the diff of expected/.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  in contract-kotlin-dtos.js a deprecated response field no longer marked `@Deprecated` → red:
 *      “the data classes, enums and test builders equal the reviewed files”
 *   B  in contract-kotlin-api.js the `@Query` default (`withDefault`) dropped → red: “the Retrofit interface
 *      equals the reviewed file”
 *   C  files() in contract-kotlin-api.js no longer resets the mapping → red: “a small mapping does not leak
 *      into the next run”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dtos = require('../../scripts/generate/contract-kotlin-dtos.js');
const api = require('../../scripts/generate/contract-kotlin-api.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'contract-kotlin');
const EXPECTED = path.join(DIR, 'expected');
const doc = JSON.parse(fs.readFileSync(path.join(DIR, 'openapi.json'), 'utf8'));
const spec = JSON.parse(fs.readFileSync(path.join(DIR, 'app-api.json'), 'utf8'));
const MAPPING = {
  OMIT: new Set(),
  DOMAIN_TYPES: {},
  NAMES: {},
  FIELD_TYPES: {},
  DEFAULTS: {},
  PROPERTIES: {},
  CONSTANTS: {},
  NULLABLE: new Set(),
  REQUIRED: new Set(),
  NULL_SEND: new Set(),
  REQUESTS: { 'PUT /api/v2/probes/{id}': 'ProbeUpdate' },
};

/** Generated text against expected/<name>; with UPDATE_SNAPSHOTS=1 the file is written instead. */
function compare(/** @type {Record<string, string>} */ generated) {
  for (const [name, text] of Object.entries(generated)) {
    const file = path.join(EXPECTED, path.basename(name));
    if (process.env.UPDATE_SNAPSHOTS === '1') fs.writeFileSync(file, text);
    assert.equal(text, fs.readFileSync(file, 'utf8'), `${path.basename(name)} differs from expected/`);
  }
  return Object.keys(generated).map(n => path.basename(n));
}

test('the data classes, enums and test builders equal the reviewed files', () => {
  const written = compare(Object.fromEntries(dtos.files(doc, /** @type {any} */ (MAPPING))));
  assert.deepEqual(written, ['ContractProbes.kt', 'ContractSamples.kt']);
});

test('the Retrofit interface equals the reviewed file', () => {
  assert.deepEqual(compare(api.files(doc, spec, MAPPING)), ['ProbesApi.kt']);
});

test('a small mapping does not leak into the next run', () => {
  api.files(doc, spec, MAPPING);
  // appRoutes() takes no mapping and reads the standard one, which has no body type for the fixture's route.
  assert.throws(() => api.appRoutes(doc, spec), /PUT \/api\/v2\/probes\/\{id\} body without a generated type/);
});
